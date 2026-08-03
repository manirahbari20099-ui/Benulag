const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.static('public'));

// اتصال به PostgreSQL روی Railway
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: { rejectUnauthorized: false }
});

pool.connect((err) => {
    if (err) {
        console.error('❌ Database connection error:', err);
    } else {
        console.log('✅ Connected to PostgreSQL!');
    }
});

// ============= API ENDPOINTS =============

// دریافت کاربر
app.get('/api/user/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const result = await pool.query('SELECT * FROM users WHERE user_id = $1', [userId]);
        res.json(result.rows[0] || null);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ایجاد کاربر جدید
app.post('/api/user', async (req, res) => {
    try {
        const { user_id } = req.body;
        const result = await pool.query(
            `INSERT INTO users (user_id, tokens, channel_joined, group_joined, created_at) 
             VALUES ($1, 0, false, false, NOW()) RETURNING *`,
            [user_id]
        );
        res.json(result.rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// بروزرسانی کاربر
app.put('/api/user/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const updates = req.body;
        const fields = Object.keys(updates);
        const values = Object.values(updates);
        
        let query = 'UPDATE users SET ';
        const setClause = fields.map((f, i) => `${f} = $${i + 2}`).join(', ');
        query += setClause + ' WHERE user_id = $1 RETURNING *';
        
        const result = await pool.query(query, [userId, ...values]);
        res.json(result.rows[0] || null);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// دریافت چک‌های روزانه
app.get('/api/daily/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const result = await pool.query(
            'SELECT * FROM daily_checks WHERE user_id = $1 ORDER BY check_date DESC',
            [userId]
        );
        res.json(result.rows || []);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ثبت چک روزانه
app.post('/api/daily', async (req, res) => {
    try {
        const { user_id, check_date, tokens_earned } = req.body;
        const result = await pool.query(
            `INSERT INTO daily_checks (user_id, check_date, tokens_earned) 
             VALUES ($1, $2, $3) RETURNING *`,
            [user_id, check_date, tokens_earned]
        );
        
        // بروزرسانی توکن کاربر
        await pool.query(
            'UPDATE users SET tokens = tokens + $1, daily_check_count = daily_check_count + 1 WHERE user_id = $2',
            [tokens_earned || 5, user_id]
        );
        
        res.json(result.rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// دریافت referrals
app.get('/api/referrals/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const result = await pool.query(
            'SELECT * FROM referrals WHERE referrer_id = $1',
            [userId]
        );
        res.json(result.rows || []);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// ثبت referral
app.post('/api/referral', async (req, res) => {
    try {
        const { referrer_id, referred_id } = req.body;
        
        // بررسی تکراری نبودن
        const check = await pool.query(
            'SELECT * FROM referrals WHERE referrer_id = $1 AND referred_id = $2',
            [referrer_id, referred_id]
        );
        if (check.rows.length > 0) {
            return res.status(400).json({ error: 'Already referred' });
        }
        
        const result = await pool.query(
            `INSERT INTO referrals (referrer_id, referred_id, tokens_earned) 
             VALUES ($1, $2, 20) RETURNING *`,
            [referrer_id, referred_id]
        );
        
        // اضافه کردن توکن به معرف
        await pool.query(
            'UPDATE users SET tokens = tokens + 20, referral_count = referral_count + 1, referral_earned = referral_earned + 20 WHERE user_id = $1',
            [referrer_id]
        );
        
        res.json(result.rows[0]);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// دریافت تسک‌ها
app.get('/api/tasks', async (req, res) => {
    try {
        const result = await pool.query(
            'SELECT * FROM tasks WHERE is_active = true ORDER BY created_at DESC'
        );
        res.json(result.rows || []);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// دریافت تسک‌های تکمیل شده
app.get('/api/completed/:userId', async (req, res) => {
    try {
        const { userId } = req.params;
        const result = await pool.query(
            'SELECT * FROM completed_tasks WHERE user_id = $1',
            [userId]
        );
        res.json(result.rows || []);
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// تکمیل تسک
app.post('/api/complete-task', async (req, res) => {
    try {
        const { user_id, task_id, code } = req.body;
        
        // بررسی کد تسک
        const taskCheck = await pool.query(
            'SELECT * FROM tasks WHERE task_id = $1 AND verify_code = $2',
            [task_id, code]
        );
        if (taskCheck.rows.length === 0) {
            return res.status(400).json({ error: 'Invalid code' });
        }
        
        const task = taskCheck.rows[0];
        
        // بررسی تکراری نبودن
        const check = await pool.query(
            'SELECT * FROM completed_tasks WHERE user_id = $1 AND task_id = $2',
            [user_id, task_id]
        );
        if (check.rows.length > 0) {
            return res.status(400).json({ error: 'Already completed' });
        }
        
        await pool.query(
            'INSERT INTO completed_tasks (user_id, task_id) VALUES ($1, $2)',
            [user_id, task_id]
        );
        
        await pool.query(
            'UPDATE users SET tokens = tokens + $1 WHERE user_id = $2',
            [task.reward, user_id]
        );
        
        res.json({ success: true, reward: task.reward });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// آمار کلی (ادمین)
app.get('/api/admin/stats', async (req, res) => {
    try {
        const users = await pool.query('SELECT COUNT(*) as total FROM users');
        const today = new Date().toISOString().split('T')[0];
        const todayUsers = await pool.query(
            'SELECT COUNT(*) as today FROM users WHERE created_at::date = $1',
            [today]
        );
        const totalTokens = await pool.query('SELECT SUM(tokens) as total FROM users');
        
        res.json({
            totalUsers: users.rows[0].total,
            todayUsers: todayUsers.rows[0].today,
            totalTokens: totalTokens.rows[0].total || 0
        });
    } catch (error) {
        res.status(500).json({ error: error.message });
    }
});

// صفحه اصلی
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.listen(PORT, () => {
    console.log(`🚀 Server running on port ${PORT}`);
});
