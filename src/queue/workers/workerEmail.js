

//consumers
import { Worker } from "bullmq";
import { redis } from "../redisSetup.js";
import { sendTestEmail } from '../../email/controller.js'
new Worker(
  "email",
  async job => {
    const {  userId,title,startTime,email} = job.data;
    const subject = `Event Reminder`
    const message = `Event for UserId: ${userId}, Event title : ${title}, will start at ${startTime}`
    sendTestEmail(email, subject, message )
    // await createEmailService({
    //   userId,
    //   title,
    //   message,
    //   type,
    //   metadata
    // });
  },
  { connection: redis }
);
