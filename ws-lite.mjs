import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD_BYTES = 64 * 1024;

export function encodeFrame(opcode, payloadBuf) {
  const payload = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = payload.length;
  let header;
  if (len < 126) {
    header = Buffer.allocUnsafe(2);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = len;
  } else if (len < 65536) {
    header = Buffer.allocUnsafe(4);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = 0x80 | (opcode & 0x0f);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, payload]);
}

export class LiteWebSocket extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.readyState = 1; // OPEN
    this.buffer = Buffer.alloc(0);
    this.fragmentOpcode = 0;
    this.fragmentChunks = [];

    socket.setNoDelay(true);
    socket.on('data', chunk => this._onData(chunk));
    socket.on('close', () => this._finalizeClose());
    socket.on('end', () => this._finalizeClose());
    socket.on('error', err => {
      if (this.listenerCount('error') > 0) this.emit('error', err);
      this._finalizeClose();
    });
  }

  send(text) {
    if (this.readyState !== 1 || this.socket.destroyed) return false;
    try {
      const buf = encodeFrame(0x1, Buffer.from(String(text), 'utf8'));
      this.socket.write(buf);
      return true;
    } catch {
      return false;
    }
  }

  ping(data = '') {
    if (this.readyState !== 1 || this.socket.destroyed) return;
    try {
      this.socket.write(encodeFrame(0x9, Buffer.from(data)));
    } catch {}
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 2; // CLOSING
    try {
      const reasonBuf = Buffer.from(String(reason), 'utf8').subarray(0, 120);
      const body = Buffer.allocUnsafe(2 + reasonBuf.length);
      body.writeUInt16BE(code, 0);
      reasonBuf.copy(body, 2);
      this.socket.end(encodeFrame(0x8, body));
    } catch {
      this.socket.destroy();
    }
    this._finalizeClose();
  }

  _finalizeClose() {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    this.emit('close');
  }

  _onData(chunk) {
    if (this.readyState >= 2) return;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;

    while (this.buffer.length >= 2) {
      const b0 = this.buffer[0];
      const b1 = this.buffer[1];
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let payloadLen = b1 & 0x7f;
      let offset = 2;

      if (payloadLen === 126) {
        if (this.buffer.length < 4) return;
        payloadLen = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (this.buffer.length < 10) return;
        const bigLen = this.buffer.readBigUInt64BE(2);
        if (bigLen > BigInt(MAX_PAYLOAD_BYTES)) {
          this.close(1009, 'Message too big');
          return;
        }
        payloadLen = Number(bigLen);
        offset = 10;
      }

      if (payloadLen > MAX_PAYLOAD_BYTES) {
        this.close(1009, 'Message too big');
        return;
      }

      const maskBytes = masked ? 4 : 0;
      if (this.buffer.length < offset + maskBytes + payloadLen) return;

      let maskKey = null;
      if (masked) {
        maskKey = this.buffer.subarray(offset, offset + 4);
        offset += 4;
      }

      const payload = Buffer.from(this.buffer.subarray(offset, offset + payloadLen));
      this.buffer = this.buffer.subarray(offset + payloadLen);

      if (masked && maskKey) {
        for (let i = 0; i < payload.length; i++) {
          payload[i] ^= maskKey[i & 3];
        }
      }

      if (opcode === 0x8) {
        // Close
        this.close(1000, 'Normal closure');
        return;
      }
      if (opcode === 0x9) {
        // Ping -> Pong
        if (!this.socket.destroyed) this.socket.write(encodeFrame(0xa, payload));
        continue;
      }
      if (opcode === 0xa) {
        // Pong
        continue;
      }

      if (opcode === 0x1 || opcode === 0x2) {
        if (fin) {
          if (opcode === 0x1) this.emit('message', payload.toString('utf8'));
        } else {
          this.fragmentOpcode = opcode;
          this.fragmentChunks = [payload];
        }
      } else if (opcode === 0x0 && this.fragmentOpcode) {
        this.fragmentChunks.push(payload);
        const total = this.fragmentChunks.reduce((sum, b) => sum + b.length, 0);
        if (total > MAX_PAYLOAD_BYTES) {
          this.close(1009, 'Message too big');
          return;
        }
        if (fin) {
          const joined = Buffer.concat(this.fragmentChunks);
          const op = this.fragmentOpcode;
          this.fragmentOpcode = 0;
          this.fragmentChunks = [];
          if (op === 0x1) this.emit('message', joined.toString('utf8'));
        }
      }
    }
  }
}

export function upgradeToWebSocket(request, socket, head) {
  const upgrade = String(request.headers.upgrade || '').toLowerCase();
  const key = request.headers['sec-websocket-key'];
  if (upgrade !== 'websocket' || !key) {
    socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return null;
  }

  const accept = createHash('sha1').update(String(key).trim() + WS_GUID).digest('base64');
  const headers = [
    'HTTP/1.1 101 Switching Protocols',
    'Upgrade: websocket',
    'Connection: Upgrade',
    `Sec-WebSocket-Accept: ${accept}`,
    '\r\n',
  ].join('\r\n');

  socket.write(headers);
  const ws = new LiteWebSocket(socket);
  if (head && head.length > 0) {
    ws._onData(head);
  }
  return ws;
}
