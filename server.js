const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 8080;
const DISPLAY = process.env.DISPLAY || ':0.0';
const RESOLUTION = process.env.RESOLUTION || '1280x720';
const FPS = process.env.FPS || '24';

const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/x11ubuntusite.html') {
    fs.readFile(path.join(__dirname, 'x11ubuntusite.html'), (err, data) => {
      if (err) {
        res.writeHead(500);
        return res.end('Error loading x11ubuntusite.html');
      }
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end(data);
    });
  } else {
    res.writeHead(404);
    res.end('Not Found');
  }
});

const wss = new WebSocketServer({ server });
let ffmpeg = null;

function startCapture() {
  if (ffmpeg) return;

  ffmpeg = spawn('ffmpeg', [
    '-f', 'x11grab',
    '-framerate', FPS,
    '-video_size', RESOLUTION,
    '-i', DISPLAY,
    '-f', 'mjpeg',
    '-q:v', '5',       // Quality: 2 (best) to 31 (lowest)
    'pipe:1'
  ]);

  let buffer = Buffer.alloc(0);
  const SOI = Buffer.from([0xff, 0xd8]); // JPEG Start of Image
  const EOI = Buffer.from([0xff, 0xd9]); // JPEG End of Image

  ffmpeg.stdout.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    let start = buffer.indexOf(SOI);
    let end = buffer.indexOf(EOI, start + 2);

    while (start !== -1 && end !== -1) {
      const frame = buffer.subarray(start, end + 2);
      buffer = buffer.subarray(end + 2);

      for (const client of wss.clients) {
        // Skip frame if client socket is backed up
        if (client.readyState === 1 && client.bufferedAmount < 1024 * 512) {
          client.send(frame, { binary: true });
        }
      }

      start = buffer.indexOf(SOI);
      end = buffer.indexOf(EOI, start + 2);
    }
  });

  ffmpeg.stderr.on('data', (err) => {
    // Uncomment to debug ffmpeg issues:
    // console.error(err.toString());
  });

  ffmpeg.on('close', () => {
    ffmpeg = null;
  });
}

function stopCapture() {
  if (ffmpeg && wss.clients.size === 0) {
    ffmpeg.kill('SIGTERM');
    ffmpeg = null;
  }
}

wss.on('connection', (ws) => {
  startCapture();
  ws.on('close', stopCapture);
});

server.listen(PORT, () => {
  console.log(`X11 streamer running on http://0.0.0.0:${PORT} (DISPLAY=${DISPLAY})`);
});