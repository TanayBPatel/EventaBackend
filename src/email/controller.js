// controllers/email.controller.js
import { sendEmail } from "./service.js";

export const sendTestEmail = async (to, subject, message ) => {

  await sendEmail({
    to,
    subject,
    html: `<p>${message}</p>`
  });

};
