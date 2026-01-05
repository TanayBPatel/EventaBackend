import QRCode from 'qrcode';
import { generateQRToken } from './encryption.js';

export const generateQRCode = async () => {
  try {
    const token = generateQRToken();
    const qrCodeDataURL = await QRCode.toDataURL(token, {
      errorCorrectionLevel: 'H',
      type: 'image/png',
      width: 400,
      margin: 2,
    });
    
    return {
      dataURL: qrCodeDataURL,
      token,
    };
  } catch (error) {
    console.error('QR generation error:', error);
    throw new Error('Failed to generate QR code');
  }
};

export const generateQRCodeBuffer = async () => {
  try {
    const token = generateQRToken();
    const buffer = await QRCode.toBuffer(token, {
      errorCorrectionLevel: 'H',
      type: 'png',
      width: 400,
      margin: 2,
    });
    
    return { buffer, token };
  } catch (error) {
    console.error('QR generation error:', error);
    throw new Error('Failed to generate QR code');
  }
};
