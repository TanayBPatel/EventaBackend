import { auth } from "../../config/auth.js";
import { logAudit } from '../../utils/logger.js';
import * as authService from './service.js';

/**
 * USER REGISTRATION
 * Better Auth handles password hashing and Polar synchronization.
 */
export const register = async (req, res, next) => {
  try {
    const { email, password, name, role, city, phone } = req.body;

    const { headers, response } = await auth.api.signUpEmail({
      returnHeaders: true,
      body: {
        email,
        password,
        name,
        role: role || 'USER',
        city,
        phone
      }
    });

    const cookie = headers?.get("set-cookie");
    if (cookie) {
      res.setHeader("Set-Cookie", cookie);
    }

    const user = response.user;

    await logAudit(user.id, 'USER_REGISTERED', 'user', user.id);

    res.status(201).json({
      success: true,
      message: 'User registered successfully and synced to Polar',
      data: { user }
    });
  } catch (error) {
    next(error);
  }
};

/**
 * USER LOGIN
 * Automatically sets the 'better-auth.session_token' cookie.
 */
export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;

    const { headers, response } = await auth.api.signInEmail({
      returnHeaders: true,
      body: { email, password },
      headers: req.headers,
    });

    const cookie = headers?.get("set-cookie");
    if (cookie) {
      res.setHeader("Set-Cookie", cookie);
    }

    await logAudit(response.user.id, 'USER_LOGGED_IN', 'user', response.user.id);

    res.json({
      success: true,
      message: 'Login successful',
      data: response
    });
  } catch (error) {
    next(error);
  }
};

/**
 * USER LOGOUT
 * Destroys the session on the server and clears the cookie.
 */
export const logout = async (req, res, next) => {
  try {
    const { headers } = await auth.api.signOut({
      headers: req.headers,
      returnHeaders: true
    });

    const cookie = headers?.get("set-cookie");
    if (cookie) {
      res.setHeader("Set-Cookie", cookie);
    }

    res.json({
      success: true,
      message: 'Logout successful',
    });
  } catch (error) {
    next(error);
  }
};

/**
 * GET PROFILE
 * Uses the user object already attached by the 'authenticate' middleware.
 */
export const getCurrentUser = async (req, res, next) => {
  try {
    // We reuse your service to get full details like city name
    const user = await authService.getUserById(req.user.id);

    res.json({
      success: true,
      data: { user },
    });
  } catch (error) {
    next(error);
  }
};

/**
 * UPDATE PROFILE
 */
export const updateProfile = async (req, res, next) => {
  try {
    const { name, phone, city } = req.body;

    // Better Auth has an internal update user method, 
    // but we keep your service to maintain your specific DB structure.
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

/**
 * CHANGE PASSWORD
 */
export const changePassword = async (req, res, next) => {
  try {
    const { currentPassword, newPassword } = req.body;

    // We use Better Auth's secure password change method
    await auth.api.changePassword({
      body: {
        currentPassword,
        newPassword
      },
      headers: req.headers
    });

    await logAudit(req.user.id, 'PASSWORD_CHANGED', 'user', req.user.id);

    res.json({
      success: true,
      message: 'Password changed successfully',
    });
  } catch (error) {
    next(error);
  }
};
