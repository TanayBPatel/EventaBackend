import crypto from 'node:crypto';
import * as eventsService from './service.js';
import { logAudit } from '../../utils/logger.js';
import { pccdEngine } from '../botDetection/PccdEngine.js';
import { recordScarceActionAsync } from '../botDetection/liveIngest.js';
import { searchEvents as searchEventsService } from '../search/service.js';

export const createEvent = async (req, res, next) => {
  try {
    const eventData = {
      ...req.body,
      organizerId: req.user.id,
    };
    
    const event = await eventsService.createEvent(eventData);
    
    await logAudit(req.user.id, 'EVENT_CREATED', 'event', event.id);
    
    res.status(201).json({
      success: true,
      message: 'Event created successfully',
      data: { event },
    });
  } catch (error) {
    next(error);
  }
};

export const getAllEvents = async (req, res, next) => {
  try {
    const { city, category, status, startDate, endDate, q, page = 1, limit = 20 } = req.query;
    
    const filters = {
      city,
      category,
      status,
      startDate,
      endDate,
      q,
      page: parseInt(page),
      limit: parseInt(limit),
    };
    
    const result = await eventsService.getAllEvents(filters);
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const searchEvents = async (req, res, next) => {
  try {
    const { q, city, category, limit = 20, offset = 0 } = req.query;
    const filters = {
      query: q,
      city,
      category,
      limit: parseInt(limit),
      offset: parseInt(offset),
    };
    const result = await searchEventsService(filters);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    next(error);
  }
};

export const getEventById = async (req, res, next) => {
  try {
    const event = await eventsService.getEventById(req.params.id);
    
    // Track view activity if user is logged in
    if (req.user) {
      await eventsService.trackActivity(req.user.id, event.id, 'VIEW');
    }
    
    res.json({
      success: true,
      data: { event },
    });
  } catch (error) {
    next(error);
  }
};

export const updateEvent = async (req, res, next) => {
  try {
    const event = await eventsService.updateEvent(
      req.params.id,
      req.user.id,
      req.user.role,
      req.body
    );
    
    await logAudit(req.user.id, 'EVENT_UPDATED', 'event', req.params.id);
    
    res.json({
      success: true,
      message: 'Event updated successfully',
      data: { event },
    });
  } catch (error) {
    next(error);
  }
};

export const deleteEvent = async (req, res, next) => {
  try {
    await eventsService.deleteEvent(req.params.id);
    
    await logAudit(req.user.id, 'EVENT_DELETED', 'event', req.params.id);
    
    res.json({
      success: true,
      message: 'Event deleted successfully',
    });
  } catch (error) {
    next(error);
  }
};

export const getEventSeats = async (req, res, next) => {
  try {
    const seats = await eventsService.getEventSeats(req.params.id);
    
    res.json({
      success: true,
      data: { seats },
    });
  } catch (error) {
    next(error);
  }
};

export const recordSeatActivity = async (req, res, next) => {
  try {
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || '';
    const ipHash = crypto.createHash('sha256').update(String(clientIp)).digest('hex').slice(0, 16);
    recordScarceActionAsync({
      eventId: req.params.id, userId: req.user.id, seatIds: [req.body.seatId], actionType: 'seat_view', ipHash,
    });
    res.status(202).json({ success: true });
  } catch (error) {
    next(error);
  }
};

export const getLivePccd = async (req, res, next) => {
  try {
    res.json({ success: true, data: pccdEngine.getAnalysisSnapshot(req.params.id) });
  } catch (error) {
    next(error);
  }
};

export const getMyEvents = async (req, res, next) => {
  try {
    const events = await eventsService.getEventsByOrganizer(req.user.id);
    
    res.json({
      success: true,
      data: { events },
    });
  } catch (error) {
    next(error);
  }
};

export const getOrganizerStats = async (req, res, next) => {
  try {
    const stats = await eventsService.getOrganizerStats(req.user.id);
    const { getWalletBalance } = await import('../wallet/service.js');
    const balance = await getWalletBalance(req.user.id);

    res.json({
      success: true,
      data: {
        ...stats,
        wallet_balance: balance
      },
    });
  } catch (error) {
    next(error);
  }
};
