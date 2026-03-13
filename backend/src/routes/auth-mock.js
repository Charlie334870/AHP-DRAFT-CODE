// Mock auth for development - bypasses database
import { Router } from 'express';
import jwt from 'jsonwebtoken';

const router = Router();

const REFRESH_COOKIE_NAME = 'refresh_token';
const REFRESH_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: 30 * 24 * 60 * 60 * 1000,
  path: '/api/auth',
};

const generateTokens = (userId, shopId, role) => {
  const accessToken = jwt.sign(
    { userId, shopId: shopId || null, role: role || 'CUSTOMER' },
    process.env.JWT_SECRET,
    { expiresIn: process.env.JWT_EXPIRES_IN || '8h' }
  );
  const refreshToken = jwt.sign(
    { userId },
    process.env.JWT_REFRESH_SECRET,
    { expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d' }
  );
  return { accessToken, refreshToken };
};

// Mock OTP send
router.post('/send-otp', (req, res) => {
  try {
    const { phone } = req.body;
    if (!phone) return res.status(400).json({ error: 'Phone required' });
    
    // Return mock OTP (use 123456 for testing)
    res.json({
      success: true,
      message: 'OTP sent successfully',
      mock: true,
      testOtp: '123456'
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Mock OTP verify
router.post('/verify-otp', (req, res) => {
  try {
    const { phone, otp, role } = req.body;
    if (!phone || !otp) return res.status(400).json({ error: 'Phone and OTP required' });
    
    // For testing, any OTP works
    const userId = `user_${phone}`.replace('+', '');
    const { accessToken, refreshToken } = generateTokens(userId, null, role || 'CUSTOMER');
    
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);
    
    res.json({
      success: true,
      accessToken,
      user: {
        userId,
        phone,
        role: role || 'CUSTOMER',
        name: 'Test User',
        shopId: null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Mock Firebase
router.post('/firebase', (req, res) => {
  try {
    const { firebaseToken, role } = req.body;
    if (!firebaseToken) return res.status(400).json({ error: 'Token required' });
    
    const userId = `firebase_user_${Date.now()}`;
    // Convert frontend role format to backend format
    const normalizedRole = role === 'shop' ? 'SHOP_OWNER' : 'CUSTOMER';
    const { accessToken, refreshToken } = generateTokens(userId, null, normalizedRole);
    
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);
    
    res.json({
      success: true,
      accessToken,
      user: {
        userId,
        email: 'user@example.com',
        role: normalizedRole,
        name: 'Firebase User',
        shopId: null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Mock Google login
router.post('/google', (req, res) => {
  try {
    const { token, role } = req.body;
    const userId = `google_user_${Date.now()}`;
    const { accessToken, refreshToken } = generateTokens(userId, null, role || 'CUSTOMER');
    
    res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);
    
    res.json({
      success: true,
      accessToken,
      user: {
        userId,
        email: 'user@gmail.com',
        role: role || 'CUSTOMER',
        name: 'Google User',
        shopId: null
      }
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Mock refresh token
router.post('/refresh', (req, res) => {
  try {
    const refreshToken = req.cookies.refresh_token;
    if (!refreshToken) return res.status(401).json({ error: 'No token' });
    
    const decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    const { accessToken } = generateTokens(decoded.userId, null, 'CUSTOMER');
    
    res.json({ accessToken });
  } catch (err) {
    res.status(401).json({ error: 'Invalid token' });
  }
});

// Admin login — email + password (uses real DB via bcrypt)
router.post('/admin-login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, error: { code: 'MISSING_CREDENTIALS', message: 'Email and password are required' } });
    }

    // Lazy-import prisma and bcrypt only when needed
    const { default: prisma } = await import('../db/prisma.js');
    const { default: bcrypt } = await import('bcryptjs');

    const user = await prisma.user.findUnique({
      where: { email: email.toLowerCase().trim() },
      include: { shop: true },
    });

    const dummyHash = '$2a$12$invalidhashforconstanttimecomparison0000000000000000000';
    const hash = user?.passwordHash || dummyHash;
    const valid = await bcrypt.compare(password, hash);

    if (!user || user.role !== 'PLATFORM_ADMIN' || !valid || !user.passwordHash) {
      return res.status(401).json({ success: false, error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' } });
    }

    if (!user.isActive) {
      return res.status(403).json({ success: false, error: { code: 'ACCOUNT_INACTIVE', message: 'Account is deactivated' } });
    }

    await prisma.user.update({ where: { userId: user.userId }, data: { lastLoginAt: new Date() } });

    const { accessToken, refreshToken } = generateTokens(user.userId, user.shopId, user.role);

    // Store refresh token in DB
    await prisma.refreshToken.create({
      data: { userId: user.userId, token: refreshToken, expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) },
    });

    res.cookie(REFRESH_COOKIE_NAME, refreshToken, REFRESH_COOKIE_OPTIONS);

    const userPayload = { userId: user.userId, phone: user.phone, email: user.email, name: user.name, avatarUrl: user.avatarUrl, role: user.role, shopId: user.shopId, shop: user.shop };
    res.json({ success: true, data: { accessToken, expiresIn: 28800, isNewUser: false, user: userPayload }, accessToken, refreshToken, isNewUser: false, user: userPayload });
  } catch (err) {
    console.error('[admin-login]', err);
    res.status(500).json({ error: 'Server error' });
  }
});

// Mock logout
router.post('/logout', (req, res) => {
  res.clearCookie(REFRESH_COOKIE_NAME, { path: '/api/auth' });
  res.json({ success: true });
});

export default router;
