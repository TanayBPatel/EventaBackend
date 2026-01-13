// services/email.service.js
import { mailTransporter } from "../config/mail.js";
import { config } from "../config/env.js";

export const sendEmail = async ({ to, subject, html }) => {
  return mailTransporter.sendMail({
    from: config.mail.from,
    to,
    subject,
    html
  });
};
