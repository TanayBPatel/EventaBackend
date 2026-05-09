import { pool } from '../../config/database.js';
import { hashPassword, comparePassword } from '../../utils/encryption.js';
import { generateToken } from '../../utils/jwt.js';
import { AppError } from '../../middleware/errorHandler.js';

export const createUser = async (userData) => {
  const { email, password, name, role, city, phone } = userData;
  
  // Check if user exists
  const existingUser = await pool.query(
    'SELECT id FROM users WHERE email = $1',
    [email]
  );
  
  if (existingUser.rows.length > 0) {
    throw new AppError('User already exists', 409);
  }
  
  const hashedPassword = await hashPassword(password);
  
  const result = await pool.query(
    `INSERT INTO users (email, password, name, role, city, phone)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, email, name, role, city, phone, created_at`,
    [email, hashedPassword, name, role, city, phone]
  );
  
  return result.rows[0];
};

export const loginUser = async (email, password) => {
  const result = await pool.query(
    'SELECT * FROM users WHERE email = $1',
    [email]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('Invalid credentials', 401);
  }
  
  const user = result.rows[0];
  
  const isPasswordValid = await comparePassword(password, user.password);
  
  if (!isPasswordValid) {
    throw new AppError('Invalid credentials', 401);
  }
  
  const token = generateToken({ userId: user.id, role: user.role });
  
  delete user.password;
  
  return { user, token };
};

export const getUserById = async (userId) => {
  const result = await pool.query(
    `SELECT u.id, u.email, u.name, u.phone, u.role, u.city,
            c.name as city_name, u.preferences, u.created_at
     FROM users u
     LEFT JOIN cities c ON c.id::text = u.city OR c.name = u.city
     WHERE u.id = $1::uuid`,
    [userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('User not found', 404);
  }
  
  return result.rows[0];
};

export const updateUser = async (userId, updates) => {
  const fields = [];
  const values = [];
  let paramCount = 1;
  
  if (updates.name) {
    fields.push(`name = $${paramCount++}`);
    values.push(updates.name);
  }
  
  if (updates.phone) {
    fields.push(`phone = $${paramCount++}`);
    values.push(updates.phone);
  }
  
  if (updates.city) {
    fields.push(`city = $${paramCount++}`);
    values.push(updates.city);
  }
  
  if (fields.length === 0) {
    throw new AppError('No fields to update', 400);
  }
  
  values.push(userId);
  
  const result = await pool.query(
    `UPDATE users SET ${fields.join(', ')}
     WHERE id = $${paramCount}::uuid
     RETURNING id, email, name, phone, role, city, created_at`,
    values
  );
  
  return result.rows[0];
};

export const changePassword = async (userId, currentPassword, newPassword) => {
  const result = await pool.query(
    'SELECT password FROM users WHERE id = $1::uuid',
    [userId]
  );
  
  if (result.rows.length === 0) {
    throw new AppError('User not found', 404);
  }
  
  const isPasswordValid = await comparePassword(currentPassword, result.rows[0].password);
  
  if (!isPasswordValid) {
    throw new AppError('Current password is incorrect', 401);
  }
  
  const hashedPassword = await hashPassword(newPassword);
  
  await pool.query(
    'UPDATE users SET password = $1 WHERE id = $2::uuid',
    [hashedPassword, userId]
  );
};
