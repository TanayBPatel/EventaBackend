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
    const result = await walletService.withdrawFunds(req.user.id, amount, payoutMethod, payoutDetails);
    res.json({
      success: true,
      data: result
    });
  } catch (error) {
    next(error);
  }
};
