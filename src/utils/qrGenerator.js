import QRCode from 'qrcode';
import { generateQRPayload } from './encryption.js';

export const generateQRCode = async (ticketId, eventId, userId) => {
  try {
    const payload = generateQRPayload(ticketId, eventId, userId);
    const qrCodeDataURL = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'H',
      type: 'image/png',
      width: 400,
      margin: 2,
    });
    
    return {
      dataURL: qrCodeDataURL,
      payload,
    };
  } catch (error) {
    console.error('QR generation error:', error);
    throw new Error('Failed to generate QR code');
  }
};

export const generateQRCodeBuffer = async (ticketId, eventId, userId) => {
  try {
    const payload = generateQRPayload(ticketId, eventId, userId);
    const buffer = await QRCode.toBuffer(payload, {
      errorCorrectionLevel: 'H',
      type: 'png',
      width: 400,
      margin: 2,
    });
    
    return buffer;
  } catch (error) {
    console.error('QR generation error:', error);
    throw new Error('Failed to generate QR code');
  }
};
