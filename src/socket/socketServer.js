import { Server } from "socket.io";
import socketAuth from './middleware.js';
import Redis from 'ioredis';
import { config } from '../config/env.js';

export let io;

export const socketInit = (server) => {
  io = new Server(server, {
    cors: { 
      // Same allow-list as Express CORS and better-auth trustedOrigins.
      origin: config.cors.origins,
      credentials: true  
    }
  });

  io.use(socketAuth);

  const subscriber = new Redis(config.redis.url, {
    maxRetriesPerRequest: null
  });

  subscriber.subscribe("socket:notification");
  subscriber.on("message", (channel, message) => {
    if (channel === "socket:notification") {
      try {
        const data = JSON.parse(message);
        console.log(`[DEBUG] Socket emitting notification to user:${data.userId}`);
        io.to(`user:${data.userId}`).emit("notification", data);
      } catch (err) {
        console.error("Redis message parse error:", err);
      }
    }
  });

  io.on("connection", (socket) => {
    const userId = socket.user.id;
    const roomName = `user:${userId}`;
    socket.join(roomName);
    console.log(`[DEBUG] Socket: User ${userId} joined room ${roomName}`);

    socket.on('disconnect', () => {
      console.log(`[DEBUG] Socket: User ${userId} disconnected`);
    });
  });
};
