const express = require("express");
const cors = require("cors");
const http = require("http");
const socketIo = require("socket.io");
const admin = require("firebase-admin");
const jwt = require("jsonwebtoken");
const authRoutes = require("./routes/auth.js");
const userRoutes = require("./routes/user.js");
const quizRoutes = require("./routes/quiz.js");
require("dotenv").config();

const app = express();
const server = http.createServer(app);

const io = socketIo(server, {
  cors: {
    origin: "*",
    methods: ["GET", "POST"],
  },
});

const PORT = process.env.PORT || 5000;

// ===== FIRESTORE INIT =====
admin.initializeApp({
  credential: admin.credential.applicationDefault(),
});
const db = admin.firestore();
console.log("Firestore connected successfully");

// ===== MIDDLEWARE =====
app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ===== BASIC ROUTE =====
app.get("/", (req, res) => {
  res.send("Backend is running (no Twilio)");
});

// ===== API ROUTES =====
app.use("/auth", authRoutes);
app.use("/api", userRoutes);
app.use("/quiz", quizRoutes);


// ===== SOCKET + WEBRTC =====
const rooms = new Map();
const users = new Map();

io.on("connection", (socket) => {
  console.log("New client connected:", socket.id);

  socket.on("join-room", ({ roomId, userId, userName }) => {
    console.log(`User ${userName} (${userId}) joining room ${roomId}`);

    socket.join(roomId);
    users.set(socket.id, { userId, userName, roomId });

    if (!rooms.has(roomId)) rooms.set(roomId, new Set());
    rooms.get(roomId).add(socket.id);

    const otherUsers = Array.from(rooms.get(roomId))
      .filter((id) => id !== socket.id)
      .map((id) => ({
        socketId: id,
        ...users.get(id),
      }));

    socket.emit("existing-users", otherUsers);
    socket.to(roomId).emit("user-joined", {
      socketId: socket.id,
      userId,
      userName,
    });
  });

  socket.on("offer", ({ offer, to }) => {
    io.to(to).emit("offer", {
      offer,
      from: socket.id,
      ...users.get(socket.id),
    });
  });

  socket.on("answer", ({ answer, to }) => {
    io.to(to).emit("answer", { answer, from: socket.id });
  });

  socket.on("ice-candidate", ({ candidate, to }) => {
    io.to(to).emit("ice-candidate", { candidate, from: socket.id });
  });

  socket.on("toggle-media", ({ type, enabled }) => {
    const user = users.get(socket.id);
    if (user?.roomId) {
      socket.to(user.roomId).emit("user-media-toggle", {
        socketId: socket.id,
        type,
        enabled,
      });
    }
  });

  socket.on("leave-room", () => handleDisconnect(socket));
  socket.on("disconnect", () => {
    console.log("Client disconnected:", socket.id);
    handleDisconnect(socket);
  });

  function handleDisconnect(socket) {
    const user = users.get(socket.id);
    if (user?.roomId) {
      const room = rooms.get(user.roomId);
      if (room) {
        room.delete(socket.id);
        if (!room.size) rooms.delete(user.roomId);
        else
          socket.to(user.roomId).emit("user-left", {
            socketId: socket.id,
            userId: user.userId,
          });
      }
    }
    users.delete(socket.id);
  }
});

// ===== START SERVER =====
server.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
  console.log("WebRTC Signaling Server ready");
});
