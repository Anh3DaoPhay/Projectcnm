let ioInstance = null;

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeFloor(value) {
  return normalizeText(value).toLowerCase();
}

function buildRadarRoom(floor) {
  return `radar:floor:${floor}`;
}

function buildCanteenRoom(canteenId) {
  return `canteen:${canteenId}`;
}

function emitRadarOrderUpsert(order) {
  if (!ioInstance) {
    return;
  }

  const floor = normalizeFloor(order.floor);
  if (!floor) {
    return;
  }

  const room = buildRadarRoom(floor);
  ioInstance.to(room).emit("radar:order-upsert", {
    orderId: order.id,
    canteenId: order.canteenId,
    buildingCode: order.buildingCode,
    floor: order.floor,
    lat: Number(order.lat),
    lng: Number(order.lng),
    status: order.status,
    expiresAt: order.expiresAt,
    quantity: Number(order.quantity || 0),
  });
}

function emitRadarOrderRemoved(order) {
  if (!ioInstance) {
    return;
  }

  const floor = normalizeFloor(order.floor);
  if (!floor) {
    return;
  }

  const room = buildRadarRoom(floor);
  ioInstance.to(room).emit("radar:order-removed", {
    orderId: order.id,
    status: order.status,
  });
}

function emitGroupCreated(group) {
  if (!ioInstance) {
    return;
  }

  ioInstance.to(buildCanteenRoom(group.canteenId)).emit("canteen:group-created", group);
}

function initRadarGateway(io) {
  ioInstance = io;

  io.on("connection", (socket) => {
    socket.on("radar:subscribe", (payload = {}) => {
      const floor = normalizeFloor(payload.floor);

      if (!floor) {
        socket.emit("radar:error", {
          message: "Subscription radar khong hop le.",
        });
        return;
      }

      socket.join(buildRadarRoom(floor));
    });

    socket.on("canteen:subscribe", (payload = {}) => {
      const canteenId = Number(payload.canteenId);
      if (!Number.isInteger(canteenId) || canteenId <= 0) {
        socket.emit("radar:error", {
          message: "Subscription canteen khong hop le.",
        });
        return;
      }

      socket.join(buildCanteenRoom(canteenId));
    });
  });
}

module.exports = {
  initRadarGateway,
  emitRadarOrderUpsert,
  emitRadarOrderRemoved,
  emitGroupCreated,
};
