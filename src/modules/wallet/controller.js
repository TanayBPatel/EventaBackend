import * as walletService from './service.js';

export const getMyWallet = async (req, res, next) => {
  try {
    const wallet = await walletService.getWallet(req.user.id);
    res.json({
      success: true,
      data: wallet
    });
  } catch (error) {
    next(error);
  }
};

export const getMyHistory = async (req, res, next) => {
  try {
    const history = await walletService.getTransactionHistory(req.user.id);
    res.json({
      success: true,
      data: history
    });
  } catch (error) {
    next(error);
  }
};

export const getBalance = async (req, res, next) => {
  try {
    const data = await walletService.getWalletWithRecentTransactions(req.user.id);
    res.json({
      success: true,
      data: data
    });
  } catch (error) {
    next(error);
  }
};

export const requestWithdrawal = async (req, res, next) => {
  try {
    const { amount, payoutMethod, payoutDetails } = req.body;
    const result = await walletService.withdrawFunds(req.user.id, amount, payoutMethod, payoutDetails, req.user.email);
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
};

export const addFunds = async (req, res, next) => {
  try {
    const { amount } = req.body;
    const paymentUrl = await walletService.initiateAddFunds(req.user.id, req.user.email, amount);
    res.json({
      success: true,
      data: { paymentUrl }
    });
  } catch (error) {
    next(error);
  }
};

export const simulateWebhook = async (req, res, next) => {
  try {
    if (process.env.NODE_ENV !== 'development') {
       return res.status(403).json({ success: false, message: 'Forbidden' });
    }
    
    const walletId = req.params.id;
    const { amount, txId } = req.body;
    const { pool } = await import('../../config/database.js');
    
    // 1. Idempotency Check
    if (txId) {
      const existing = await pool.query('SELECT id FROM wallet_transactions WHERE reference_id = $1', [txId]);
      if (existing.rows.length > 0) {
        return res.json({ success: true, message: 'Transaction already processed' });
      }
    }

    // 2. Verify wallet ownership
    const wResult = await pool.query('SELECT * FROM wallets WHERE id = $1 AND user_id = $2', [walletId, req.user.id]);
    if (wResult.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Wallet not found' });
    }

    const { transaction } = await import('../../config/database.js');
    
    await transaction(async (client) => {
      await walletService.adjustBalance(
        client, 
        req.user.id, 
        parseFloat(amount), 
        'CREDIT', 
        'DEPOSIT', 
        txId || null, 
        'WALLET_DEPOSIT',
        { simulated: true },
        'COMPLETED',
        req.user.email
      );
    });
    
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
