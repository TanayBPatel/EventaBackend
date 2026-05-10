import * as ticketsService from './service.js';

export const getTicket = async (req, res, next) => {
  try {
    const ticket = await ticketsService.getTicketById(req.params.id, req.user.id);
    
    res.json({
      success: true,
      data: { ticket },
    });
  } catch (error) {
    next(error);
  }
};

export const getMyTickets = async (req, res, next) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    
    const result = await ticketsService.getUserTickets(req.user.id, {
      status,
      page: parseInt(page),
      limit: parseInt(limit),
    });
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getTicketQR = async (req, res, next) => {
  try {
    const qr = await ticketsService.getTicketQRCode(req.params.id, req.user.id);
    
    res.json({
      success: true,
      data: { qr },
    });
  } catch (error) {
    next(error);
  }
};

export const getTicketTimeSlicedQR = async (req, res, next) => {
  try {
    const qr = await ticketsService.getTicketTimeSlicedQR(req.params.id, req.user.id);

    res.json({
      success: true,
      data: { qr },
    });
  } catch (error) {
    next(error);
  }
};

export const downloadTicket = async (req, res, next) => {
  try {
    const ticket = await ticketsService.getTicketById(req.params.id, req.user.id);
    
    // Mock PDF download
    res.json({
      success: true,
      message: 'Ticket download (PDF generation would happen here)',
      data: { ticket },
    });
  } catch (error) {
    next(error);
  }
};
