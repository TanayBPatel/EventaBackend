import { Server } from "socket.io";
import authnigga from './middleware.js'


import { redis } from "../queue/redisSetup.js";
export let io;

export const socketInit = (server) => {
  io = new Server(server, {
    cors: { 
        origin: "http://localhost:5050",
        credentials: true  
      }
  });
  io.use(authnigga)
  io.on("connection",(socket)=>{
    console.log("Client connected");

    const userId = socket.user.id;

    const roomName = `user:${userId}`;
    socket.join(roomName);

    console.log(`User ${userId} joined room ${roomName}`);
    socket.on('disconnect', () => {
      console.log('Client disconnected');
    });

    redis.subscribe("socket:notification");

  redis.on("message", (_, message) => {
    const data = JSON.parse(message);

    io.to(`user:${data.userId}`).emit("notification", data);})

    socket.emit("hii")

  })
};
