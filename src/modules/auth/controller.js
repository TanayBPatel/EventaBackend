import * as authService from './service.js';
import { generateToken } from '../../utils/jwt.js';
import { logAudit } from '../../utils/logger.js';

export const register = async (req, res, next) => {
  try {
    const { email, password, name, role, city, phone } = req.body;
    
    const user = await authService.createUser({
      email,
      password,
      name,
      role: role || 'USER',
      city,
      phone,
    });
    
    const token = generateToken({ userId: user.id, role: user.role });
    
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000, // 24 hours
    });
    
    await logAudit(user.id, 'USER_REGISTERED', 'user', user.id);
    
    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
        },
        token,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    
    const { user, token } = await authService.loginUser(email, password);
    
    res.cookie('token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      maxAge: 24 * 60 * 60 * 1000,
    });
    
    await logAudit(user.id, 'USER_LOGGED_IN', 'user', user.id);
    
    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user,
        token,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const logout = async (req, res, next) => {
  try {
    res.clearCookie('token');
    
    res.json({
      success: true,
      message: 'Logout successful',
    });
  } catch (error) {
    next(error);
  }
};

export const getCurrentUser = async (req, res, next) => {
  try {
    const user = await authService.getUserById(req.user.id);
    
    res.json({
      success: true,
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

export const updateProfile = async (req, res, next) => {
  try {
    const { name, phone, city } = req.body;
    
    const user = await authService.updateUser(req.user.id, {
      name,
      phone,
      city,
    });
    
    await logAudit(req.user.id, 'PROFILE_UPDATED', 'user', req.user.id);
    
    res.json({
      success: true,
      message: 'Profile updated successfully',
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

export const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    await authService.changePassword(req.user.id, currentPassword, newPassword);
    
    await logAudit(req.user.id, 'PASSWORD_CHANGED', 'user', req.user.id);
    
    res.json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (error) {
    next(error);
  }
};
