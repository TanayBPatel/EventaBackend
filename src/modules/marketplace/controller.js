import * as marketplaceService from './service.js';

export const listTicket = async (req, res, next) => {
  try {
    const { ticketId, price } = req.body;
    const listing = await marketplaceService.listTicketForSale(req.user.id, ticketId, price);
    
    res.status(201).json({
      success: true,
      message: 'Ticket listed for sale',
      data: { listing }
    });
  } catch (error) {
    next(error);
  }
};

export const getListings = async (req, res, next) => {
  try {
    const listings = await marketplaceService.getActiveListings();
    
    res.json({
      success: true,
      data: { listings }
    });
  } catch (error) {
    next(error);
  }
};

export const buyTicket = async (req, res, next) => {
  try {
    const listingId = req.params.id;
    const { useWallet } = req.body; // Expect useWallet in body
    const result = await marketplaceService.buyTicket(listingId, req.user.id, req.user.email, useWallet);
    
    if (result.method === 'WALLET') {
      return res.json({
        success: true,
        message: 'Purchase successful via Wallet',
        data: result
      });
    }

    res.json({
      success: true,
      message: 'Payment initiated',
      data: { paymentUrl: result }
    });
  } catch (error) {
    next(error);
  }
};

export const cancelListing = async (req, res, next) => {
  try {
    const listingId = req.params.id;
    await marketplaceService.cancelListing(req.user.id, listingId);
    
    res.json({
      success: true,
      message: 'Listing cancelled successfully'
    });
  } catch (error) {
    next(error);
  }
};

export const checkListingStatus = async (req, res, next) => {
  try {
    const listingId = req.params.id;
    const { pool } = await import('../../config/database.js');
    const result = await pool.query('SELECT status FROM marketplace_listings WHERE id = $1', [listingId]);
    
    if (result.rows.length === 0) {
       return res.status(404).json({ success: false, message: 'Listing not found' });
    }
    
    res.json({
      success: true,
      status: result.rows[0].status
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
    
    const listingId = req.params.id;
    await marketplaceService.completeMarketplacePurchase(listingId, req.user.id, `sim_${Date.now()}`);
    
    res.json({ success: true });
  } catch (error) {
    next(error);
  }
};
