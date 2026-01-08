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
    const paymentUrl = await marketplaceService.buyTicket(listingId, req.user.id, req.user.email);
    
    res.json({
      success: true,
      message: 'Payment initiated',
      data: { paymentUrl }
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
