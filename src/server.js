const http = require('http');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
require('dotenv').config();

const mediasoupService = require('./services/mediasoup.service');
const SocketService = require('./services/socket.service');

const app = express();
const server = http.createServer(app);
const PORT = process.env.PORT || 3000;

// Middleware
app.use(helmet({
  contentSecurityPolicy: false, // Disabling strict CSP for dev simplicity with mixed content/inline scripts
}));
app.use(cors());
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Health Check
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok', timestamp: new Date() });
});

// Serve Static Files
app.use(express.static('public'));

// Initialize Services and Start Server
(async () => {
  try {
    // 1. Init Mediasoup
    await mediasoupService.init();

    // 2. Init Socket.io
    new SocketService(server);

    // 3. Start Server
    server.listen(PORT, () => {
      console.log(`Server running on port ${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
  }
})();
