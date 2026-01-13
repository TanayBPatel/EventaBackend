import { pool, transaction } from '../../config/database.js';
import { AppError } from '../../middleware/errorHandler.js';
import { scheduleWalletNotification } from '../../queue/controller.js';

export const createWallet = async (userId, client = pool) => {
  const result = await client.query(
    'INSERT INTO wallets (user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING RETURNING *',
    [userId]
  );
  return result.rows[0];
};

export const getWallet = async (userId) => {
  const result = await pool.query(
    'SELECT * FROM wallets WHERE user_id = $1',
    [userId]
  );
  
  if (result.rows.length === 0) {
    // Auto-create wallet if it doesn't exist (lazy initialization)
    return await createWallet(userId);
  }
  
  return result.rows[0];
};

export const getWalletBalance = async (userId) => {
  const wallet = await getWallet(userId);
  return wallet.balance;
};

export const getTransactionHistory = async (userId) => {
  const wallet = await getWallet(userId);
  
  const result = await pool.query(
    `SELECT * FROM wallet_transactions 
     WHERE wallet_id = $1 
     ORDER BY created_at DESC`,
    [wallet.id]
  );
  
  return result.rows;
};

export const getWalletWithRecentTransactions = async (userId) => {
  const wallet = await getWallet(userId);
  
  const result = await pool.query(
    `SELECT * FROM wallet_transactions 
     WHERE wallet_id = $1 
     ORDER BY created_at DESC 
     LIMIT 5`,
    [wallet.id]
  );
  
  return {
    ...wallet,
    recent_transactions: result.rows
  };
};

/**
 * Credits the seller wallet after a sale, deducting platform fee.
 * MUST be called within a transaction client.
 */
export const creditSeller = async (client, userId, amount, listingId, userEmail = null) => {
  const fee = amount * 0.10;
  const payout = amount - fee;

  // Credit Seller Wallet
  await adjustBalance(
    client,
    userId,
    payout,
    'CREDIT',
    'SALE',
    listingId,
    'MARKETPLACE_LISTING',
    { full_price: amount, fee: fee },
    'COMPLETED',
    userEmail
  );

  // Record Platform Revenue
  await client.query(
    'INSERT INTO platform_revenue (amount, source, reference_id) VALUES ($1, $2, $3)',
    [fee, 'MARKETPLACE_FEE', listingId]
  );

  return { payout, fee };
};

/**
 * Adjusts the wallet balance.
 * MUST be called within a transaction client (client).
 */
export const adjustBalance = async (client, userId, amount, type, reason, referenceId, referenceType = null, metadata = {}, status = 'COMPLETED', userEmail = null) => {
  // 1. Lock the wallet row
  const walletResult = await client.query(
    'SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE',
    [userId]
  );

  let wallet = walletResult.rows[0];
  
  if (!wallet) {
    // If wallet doesn't exist, create it (within the same transaction)
    const newWallet = await client.query(
      'INSERT INTO wallets (user_id) VALUES ($1) RETURNING *',
      [userId]
    );
    wallet = newWallet.rows[0];
  }

  const currentBalance = parseFloat(wallet.balance);
  const adjustment = parseFloat(amount);
  
  let newBalance = currentBalance;
  
  if (type === 'CREDIT') {
    newBalance += adjustment;
  } else if (type === 'DEBIT') {
    if (currentBalance < adjustment) {
      throw new AppError('Insufficient wallet balance', 400);
    }
    newBalance -= adjustment;
  } else {
    throw new AppError('Invalid transaction type', 400);
  }

  // 2. Update Balance
  await client.query(
    'UPDATE wallets SET balance = $1, updated_at = NOW() WHERE id = $2',
    [newBalance, wallet.id]
  );

  // 3. Create Transaction Record
  await client.query(
    `INSERT INTO wallet_transactions 
     (wallet_id, amount, type, reason, reference_id, reference_type, metadata, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [wallet.id, adjustment, type, reason, referenceId, referenceType, metadata, status]
  );
  
  // 4. Schedule wallet notification if email is provided and status is COMPLETED
  if (status === 'COMPLETED' && userEmail) {
    await scheduleWalletNotification({
      userId,
      amount: adjustment,
      type,
      reason,
      email: userEmail
    });
  }

  return { ...wallet, balance: newBalance };
};

export const withdrawFunds = async (userId, amount, payoutMethod, payoutDetails) => {
  if (amount <= 0) {
    throw new AppError('Withdrawal amount must be greater than 0', 400);
  }

  return await transaction(async (client) => {
    // Use adjustBalance to debit
    // We pass 'WITHDRAWAL_REQUEST' as referenceType
    
    const metadata = { 
      payoutMethod,
      payoutDetails
    };
    
    await adjustBalance(
      client, 
      userId, 
      amount, 
      'DEBIT', 
      'WITHDRAWAL', 
      null, // No external reference ID yet
      'WITHDRAWAL_REQUEST',
      metadata,
      'PENDING'
    );

    return { message: 'Withdrawal request submitted successfully' };
  });
};
