import bcrypt from 'bcrypt';

const SALT_ROUNDS = 10;

export const hashPassword = async (password) => {
  return await bcrypt.hash(password, SALT_ROUNDS);
};

export const comparePassword = async (password, hash) => {
  return await bcrypt.compare(password, hash);
};

// Generate signed QR payload
export const generateQRPayload = (ticketId, eventId, userId) => {
  const timestamp = Date.now();
  const payload = {
    ticketId,
    eventId,
    userId,
    timestamp,
    signature: hashSync(`${ticketId}:${eventId}:${userId}:${timestamp}`),
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64');
};

// Verify QR payload
export const verifyQRPayload = (encodedPayload) => {
  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64').toString());
    const expectedSignature = hashSync(
      `${decoded.ticketId}:${decoded.eventId}:${decoded.userId}:${decoded.timestamp}`
    );
    
    if (decoded.signature !== expectedSignature) {
      return null;
    }
    
    return decoded;
  } catch (error) {
    return null;
  }
};

// Synchronous hash for signatures (not for passwords)
const hashSync = (data) => {
  return bcrypt.hashSync(data, 5);
};
