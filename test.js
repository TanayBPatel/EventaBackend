import bcrypt from 'bcrypt'
const generateQRPayload = (ticketId, eventId, userId) => {
  const timestamp = Date.now();
  console.log(hashSync(`${ticketId}:${eventId}:${userId}:${timestamp}`));

  const payload = {
    ticketId,
    eventId,
    userId,
    timestamp,
    signature: hashSync(`${ticketId}:${eventId}:${userId}:${timestamp}`),
  };
  console.log(Buffer.from(JSON.stringify(payload)).toString('base64'));

  return Buffer.from(JSON.stringify(payload)).toString('base64');
};
const hashSync = (data) => {
  return bcrypt.hashSync(data, 5);
};
generateQRPayload(1,2,3);