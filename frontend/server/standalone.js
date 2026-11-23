import http from "node:http";
import { WebSocketServer, WebSocket } from "ws";

const PORT = Number(process.env.PORT || 10000);
const HOST = "0.0.0.0";

const MAX_BUFFERED = 1_500_000;

const server = http.createServer((req, res) => {
  if (req.url === "/health" || req.url === "/") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        status: "ok",
        service: "imu-indoor-tracker-relay",
      })
    );
    return;
  }

  res.writeHead(404);
  res.end("Not found");
});

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 3 * 1024 * 1024,
});

const phones = new Map();
const dashboards = new Map();
const roles = new WeakMap();

server.on("upgrade", (req, socket, head) => {
  if (!req.url || !req.url.startsWith("/ws")) {
    socket.destroy();
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

function send(ws, message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(message));
  }
}

function sendRaw(ws, message) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(message);
  }
}

function getPhoneList() {
  return [...phones.values()].map((phone) => ({
    sid: phone.sid,
    info: phone.info,
    seen: phone.seen,
    since: phone.since,
  }));
}

function notifyDashboards() {
  const message = {
    t: "phones",
    list: getPhoneList(),
  };

  dashboards.forEach((_, ws) => send(ws, message));
}

function notifyPhones() {
  const count = dashboards.size;

  phones.forEach((phone) => {
    send(phone.ws, {
      t: "ack",
      dashboards: count,
    });
  });
}

wss.on("connection", (ws, req) => {
  let alive = true;

  ws.on("pong", () => {
    alive = true;
  });

  const heartbeat = setInterval(() => {
    if (!alive) {
      ws.terminate();
      return;
    }

    alive = false;

    try {
      ws.ping();
    } catch {
      // Socket already closed
    }
  }, 15000);

  ws.on("message", (data, isBinary) => {
    const currentRole = roles.get(ws);

    // Camera JPEG frames
    if (isBinary) {
      if (!currentRole || currentRole.role !== "phone") {
        return;
      }

      dashboards.forEach((dashboard, dashboardSocket) => {
        if (
          dashboard.sid === currentRole.sid &&
          dashboardSocket.readyState === WebSocket.OPEN &&
          dashboardSocket.bufferedAmount < MAX_BUFFERED
        ) {
          dashboardSocket.send(data, {
            binary: true,
          });
        }
      });

      const phone = phones.get(currentRole.sid);

      if (phone) {
        phone.seen = Date.now();
      }

      return;
    }

    let message;

    try {
      message = JSON.parse(data.toString());
    } catch {
      return;
    }

    // PHONE CONNECTION
    if (
      message.t === "hello" &&
      message.role === "phone" &&
      typeof message.sid === "string"
    ) {
      const sid = message.sid;

      const oldPhone = phones.get(sid);

      if (oldPhone && oldPhone.ws !== ws) {
        oldPhone.ws.terminate();
      }

      phones.set(sid, {
        ws,
        sid,
        info: message.info || {},
        seen: Date.now(),
        since: Date.now(),
        last: null,
      });

      roles.set(ws, {
        role: "phone",
        sid,
      });

      console.log("Phone connected:", sid);

      notifyDashboards();
      notifyPhones();

      return;
    }

    // DASHBOARD CONNECTION
    if (
      message.t === "hello" &&
      message.role === "dash"
    ) {
      dashboards.set(ws, {
        sid: null,
      });

      roles.set(ws, {
        role: "dash",
      });

      send(ws, {
        t: "phones",
        list: getPhoneList(),
      });

      notifyPhones();

      return;
    }

    // DASHBOARD SELECTS PHONE
    if (
      message.t === "select" &&
      currentRole &&
      currentRole.role === "dash"
    ) {
      const dashboard = dashboards.get(ws);

      if (!dashboard) {
        return;
      }

      dashboard.sid =
        typeof message.sid === "string"
          ? message.sid
          : null;

      const phone = dashboard.sid
        ? phones.get(dashboard.sid)
        : null;

      if (phone && phone.last) {
        sendRaw(ws, phone.last);
      }

      return;
    }

    // PHONE SENDS SENSOR STATE
    if (
      message.t === "state" &&
      currentRole &&
      currentRole.role === "phone"
    ) {
      const phone = phones.get(currentRole.sid);

      if (!phone) {
        return;
      }

      // Server assigns session ID
      message.sid = currentRole.sid;

      const serialized = JSON.stringify(message);

      phone.last = serialized;
      phone.seen = Date.now();

      dashboards.forEach((dashboard, dashboardSocket) => {
        if (
          dashboard.sid === currentRole.sid &&
          dashboardSocket.readyState === WebSocket.OPEN
        ) {
          dashboardSocket.send(serialized);
        }
      });
    }
  });

  ws.on("close", () => {
    clearInterval(heartbeat);

    const currentRole = roles.get(ws);

    // Phone disconnected
    if (
      currentRole &&
      currentRole.role === "phone"
    ) {
      const phone = phones.get(currentRole.sid);

      // Avoid deleting a newer connection
      if (phone && phone.ws === ws) {
        phones.delete(currentRole.sid);

        console.log(
          "Phone disconnected:",
          currentRole.sid
        );

        notifyDashboards();

        dashboards.forEach((dashboard, dashboardSocket) => {
          if (dashboard.sid === currentRole.sid) {
            send(dashboardSocket, {
              t: "gone",
              sid: currentRole.sid,
            });
          }
        });
      }
    }

    // Dashboard disconnected
    if (
      currentRole &&
      currentRole.role === "dash"
    ) {
      dashboards.delete(ws);
      notifyPhones();
    }
  });

  ws.on("error", () => {
    // Close event handles cleanup
  });
});

server.listen(PORT, HOST, () => {
  console.log(
    `IMU relay server running on http://${HOST}:${PORT}`
  );
});