import * as transfersService from './service.js';
import { logAudit } from '../../utils/logger.js';

export const initiateTransfer = async (req, res, next) => {
  try {
    const { ticketId, toEmail, message } = req.body;
    
    const transfer = await transfersService.initiateTransfer(
      req.user.id,
      ticketId,
      toEmail,
      message
    );
    
    await logAudit(req.user.id, 'TRANSFER_INITIATED', 'transfer', transfer.id, { ticketId, toEmail });
    
    res.status(201).json({
      success: true,
      message: 'Transfer initiated successfully',
      data: { transfer },
    });
  } catch (error) {
    next(error);
  }
};

export const getTransfer = async (req, res, next) => {
  try {
    const transfer = await transfersService.getTransferById(req.params.id, req.user.id);
    
    res.json({
      success: true,
      data: { transfer },
    });
  } catch (error) {
    next(error);
  }
};

export const acceptTransfer = async (req, res, next) => {
  try {
    await transfersService.acceptTransfer(req.params.id, req.user.id);
    
    await logAudit(req.user.id, 'TRANSFER_ACCEPTED', 'transfer', req.params.id);
    
    res.json({
      success: true,
      message: 'Transfer accepted successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const rejectTransfer = async (req, res, next) => {
  try {
    await transfersService.rejectTransfer(req.params.id, req.user.id);
    
    await logAudit(req.user.id, 'TRANSFER_REJECTED', 'transfer', req.params.id);
    
    res.json({
      success: true,
      message: 'Transfer rejected successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const getReceivedTransfers = async (req, res, next) => {
  try {
    const transfers = await transfersService.getReceivedTransfers(req.user.email);
    
    res.json({
      success: true,
      data: { transfers },
    });
  } catch (error) {
    next(error);
  }
};

export const getSentTransfers = async (req, res, next) => {
  try {
    const transfers = await transfersService.getSentTransfers(req.user.id);
    
    res.json({
      success: true,
      data: { transfers },
    });
  } catch (error) {
    next(error);
  }
};
