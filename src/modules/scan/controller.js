import * as scanService from './service.js';
import { logAudit } from '../../utils/logger.js';

export const validateQR = async (req, res, next) => {
  try {
    const { qrToken, eventId } = req.body;
    
    const validation = await scanService.validateQRCode(qrToken, eventId, req.user.id);
    
    res.json({
      success: true,
      data: validation,
    });
  } catch (error) {
    next(error);
  }
};

export const markTicketUsed = async (req, res, next) => {
  try {
    const { qrToken, eventId } = req.body;
    
    const ticket = await scanService.markTicketAsUsed(qrToken, eventId, req.user.id);
    
    await logAudit(req.user.id, 'TICKET_SCANNED', 'ticket', ticket.id, { eventId });
    
    res.json({
      success: true,
      message: 'Ticket marked as used successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const getScanStats = async (req, res, next) => {
  try {
    const stats = await scanService.getEventScanStats(req.params.id, req.user.id, req.user.role);
    
    res.json({
      success: true,
      data: { stats },
    });
  } catch (error) {
    next(error);
  }
};

export const getScanLogs = async (req, res, next) => {
  try {
    const { page = 1, limit = 50 } = req.query;
    
    const logs = await scanService.getEventScanLogs(req.params.id, req.user.id, req.user.role, {
      page: parseInt(page),
      limit: parseInt(limit),
    });
    
    res.json({
      success: true,
      data: logs,
    });
  } catch (error) {
    next(error);
  }
};
