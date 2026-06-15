import http from 'node:http';
import { readFile, writeFile, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const frontendRoot = path.join(projectRoot, 'frontend');
const dataFile = path.join(__dirname, 'data.json');
const port = Number(process.env.PORT || 4321);

const damageRatios = {
  none: 0,
  minor: 0.1,
  moderate: 0.35,
  severe: 0.7,
  lost: 1
};

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg'
};

async function readStore() {
  const text = await readFile(dataFile, 'utf8');
  return JSON.parse(text);
}

async function writeStore(store) {
  await writeFile(dataFile, `${JSON.stringify(store, null, 2)}\n`, 'utf8');
}

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function badRequest(message, details = {}) {
  const error = new Error(message);
  error.statusCode = 400;
  error.details = details;
  return error;
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function toNumber(value, fieldName) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue) || numberValue < 0) {
    throw badRequest(`${fieldName} 必须是非负数字`);
  }
  return Math.round(numberValue);
}

function daysBetween(startDate, endDate) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
    throw badRequest('租期日期不正确');
  }
  return Math.max(1, Math.floor((end - start) / 86400000) + 1);
}

function requireText(payload, fieldName) {
  const value = String(payload[fieldName] || '').trim();
  if (!value) {
    throw badRequest(`${fieldName} 不能为空`);
  }
  return value;
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  if (!body) {
    return {};
  }
  try {
    return JSON.parse(body);
  } catch {
    throw badRequest('请求体必须是 JSON');
  }
}

function enrichRental(rental, props) {
  return {
    ...rental,
    items: rental.items.map((item) => ({
      ...item,
      prop: props.find((prop) => prop.id === item.propId) || null
    }))
  };
}

function createCrew(store, payload) {
  const crew = {
    id: makeId('crew'),
    name: requireText(payload, 'name'),
    contactName: requireText(payload, 'contactName'),
    contactPhone: requireText(payload, 'contactPhone'),
    contactRole: String(payload.contactRole || '').trim(),
    note: String(payload.note || '').trim(),
    createdAt: new Date().toISOString()
  };

  if (store.crews.some((item) => item.name === crew.name)) {
    throw badRequest('剧组名称已存在');
  }

  store.crews.unshift(crew);
  return crew;
}

function updateCrew(store, crewId, payload) {
  const crew = store.crews.find((item) => item.id === crewId);
  if (!crew) {
    throw notFound('剧组档案不存在');
  }

  const name = requireText(payload, 'name');
  if (name !== crew.name && store.crews.some((item) => item.name === name)) {
    throw badRequest('剧组名称已存在');
  }

  crew.name = name;
  crew.contactName = requireText(payload, 'contactName');
  crew.contactPhone = requireText(payload, 'contactPhone');
  crew.contactRole = String(payload.contactRole || '').trim();
  crew.note = String(payload.note || '').trim();

  return crew;
}

function deleteCrew(store, crewId) {
  const crewIndex = store.crews.findIndex((item) => item.id === crewId);
  if (crewIndex === -1) {
    throw notFound('剧组档案不存在');
  }

  const activeRentals = store.rentals.filter(
    (rental) => rental.crewId === crewId && rental.status === 'rented'
  );
  if (activeRentals.length > 0) {
    throw badRequest('该剧组存在进行中的订单，无法删除');
  }

  const unpaidRentals = store.rentals.filter(
    (rental) => rental.crewId === crewId && rental.status === 'returned' && rental.compensationTotal > rental.paidTotal
  );
  if (unpaidRentals.length > 0) {
    throw badRequest('该剧组存在未结清的赔付欠款，无法删除');
  }

  store.crews.splice(crewIndex, 1);
  return { success: true };
}

function getCrewStats(crewId, rentals) {
  const crewRentals = rentals.filter((rental) => rental.crewId === crewId);
  const activeRentals = crewRentals.filter((rental) => rental.status === 'rented');
  const returnedRentals = crewRentals.filter((rental) => rental.status === 'returned');

  const unpaidCompensation = returnedRentals
    .filter((rental) => rental.compensationTotal > rental.paidTotal)
    .reduce((sum, rental) => sum + rental.compensationTotal - rental.paidTotal, 0);

  return {
    rentalCount: crewRentals.length,
    activeRentalCount: activeRentals.length,
    returnedRentalCount: returnedRentals.length,
    rentTotal: crewRentals.reduce((sum, rental) => sum + rental.rentTotal, 0),
    compensationTotal: crewRentals.reduce((sum, rental) => sum + rental.compensationTotal, 0),
    paidTotal: crewRentals.reduce((sum, rental) => sum + rental.paidTotal, 0),
    depositHeld: activeRentals.reduce((sum, rental) => sum + rental.depositTotal, 0),
    unpaidCompensation
  };
}

function enrichCrew(crew, rentals) {
  const stats = getCrewStats(crew.id, rentals);
  return {
    ...crew,
    ...stats,
    hasUnpaid: stats.unpaidCompensation > 0
  };
}

function enrichCrewDetail(crew, rentals, props) {
  const crewRentals = rentals
    .filter((rental) => rental.crewId === crew.id)
    .map((rental) => enrichRental(rental, props))
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  const stats = getCrewStats(crew.id, rentals);

  return {
    ...crew,
    ...stats,
    hasUnpaid: stats.unpaidCompensation > 0,
    rentals: crewRentals
  };
}

function getSummary(store) {
  const activeRentals = store.rentals.filter((rental) => rental.status === 'rented');
  const returnedRentals = store.rentals.filter((rental) => rental.status === 'returned');
  const pendingCompensations = store.rentals
    .filter((rental) => rental.status === 'returned' && rental.compensationTotal > rental.paidTotal)
    .reduce((sum, rental) => sum + rental.compensationTotal - rental.paidTotal, 0);

  return {
    propCount: store.props.length,
    availableUnits: store.props.reduce((sum, prop) => sum + prop.stockAvailable, 0),
    activeRentalCount: activeRentals.length,
    returnedRentalCount: returnedRentals.length,
    rentReceivable: store.rentals.reduce((sum, rental) => sum + rental.rentTotal, 0),
    depositHeld: activeRentals.reduce((sum, rental) => sum + rental.depositTotal, 0),
    compensationReceivable: pendingCompensations
  };
}

function createProp(store, payload) {
  const prop = {
    id: makeId('prop'),
    code: requireText(payload, 'code'),
    name: requireText(payload, 'name'),
    category: requireText(payload, 'category'),
    replacementValue: toNumber(payload.replacementValue, 'replacementValue'),
    dailyRate: toNumber(payload.dailyRate, 'dailyRate'),
    deposit: toNumber(payload.deposit, 'deposit'),
    stockTotal: toNumber(payload.stockTotal, 'stockTotal'),
    stockAvailable: toNumber(payload.stockTotal, 'stockTotal'),
    conditionNote: String(payload.conditionNote || '').trim(),
    status: 'available',
    createdAt: new Date().toISOString()
  };

  if (store.props.some((item) => item.code === prop.code)) {
    throw badRequest('道具编号已存在');
  }
  if (prop.stockTotal <= 0) {
    throw badRequest('库存数量必须大于 0');
  }

  store.props.unshift(prop);
  return prop;
}

function createRental(store, payload) {
  const days = daysBetween(payload.startDate, payload.endDate);
  const requestItems = Array.isArray(payload.items) ? payload.items : [];
  if (!requestItems.length) {
    throw badRequest('至少选择一个道具');
  }

  let crewId = payload.crewId || null;
  let crewName = payload.crewName;
  let contactName = payload.contactName;
  let contactPhone = payload.contactPhone;

  if (payload.createCrew && payload.createCrew === 'true') {
    const newCrew = createCrew(store, {
      name: payload.crewName,
      contactName: payload.contactName,
      contactPhone: payload.contactPhone,
      contactRole: payload.contactRole || '',
      note: payload.crewNote || ''
    });
    crewId = newCrew.id;
    crewName = newCrew.name;
    contactName = newCrew.contactName;
    contactPhone = newCrew.contactPhone;
  } else if (crewId) {
    const crew = store.crews.find((item) => item.id === crewId);
    if (!crew) {
      throw notFound('选择的剧组档案不存在');
    }
    crewName = crew.name;
    contactName = crew.contactName;
    contactPhone = crew.contactPhone;
  }

  const rental = {
    id: makeId('rental'),
    orderNo: `RO${new Date().toISOString().slice(0, 10).replaceAll('-', '')}${String(store.rentals.length + 1).padStart(3, '0')}`,
    crewId,
    crewName: requireText({ crewName }, 'crewName'),
    contactName: requireText({ contactName }, 'contactName'),
    contactPhone: requireText({ contactPhone }, 'contactPhone'),
    sceneName: requireText(payload, 'sceneName'),
    startDate: requireText(payload, 'startDate'),
    endDate: requireText(payload, 'endDate'),
    status: 'rented',
    rentTotal: 0,
    depositTotal: 0,
    compensationTotal: 0,
    paidTotal: 0,
    note: String(payload.note || '').trim(),
    createdAt: new Date().toISOString(),
    returnedAt: null,
    items: []
  };

  for (const requestItem of requestItems) {
    const prop = store.props.find((item) => item.id === requestItem.propId);
    if (!prop) {
      throw notFound('道具不存在');
    }
    const quantity = toNumber(requestItem.quantity, 'quantity');
    if (quantity <= 0) {
      throw badRequest('租借数量必须大于 0');
    }
    if (prop.stockAvailable < quantity) {
      throw badRequest(`${prop.name} 可租库存不足`, { propId: prop.id });
    }

    const rentAmount = prop.dailyRate * quantity * days;
    const depositAmount = prop.deposit * quantity;
    prop.stockAvailable -= quantity;
    prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';

    rental.rentTotal += rentAmount;
    rental.depositTotal += depositAmount;
    rental.items.push({
      id: makeId('item'),
      propId: prop.id,
      propName: prop.name,
      quantity,
      dailyRate: prop.dailyRate,
      deposit: prop.deposit,
      days,
      rentAmount,
      depositAmount,
      returnCondition: '',
      damageLevel: 'none',
      compensationAmount: 0
    });
  }

  store.rentals.unshift(rental);
  return rental;
}

function returnRental(store, rentalId, payload) {
  const rental = store.rentals.find((item) => item.id === rentalId);
  if (!rental) {
    throw notFound('租赁单不存在');
  }
  if (rental.status !== 'rented') {
    throw badRequest('只有租借中的订单可以归还');
  }

  const returns = Array.isArray(payload.items) ? payload.items : [];
  let compensationTotal = 0;

  rental.items = rental.items.map((item) => {
    const prop = store.props.find((current) => current.id === item.propId);
    const input = returns.find((current) => current.itemId === item.id) || {};
    const damageLevel = damageRatios[input.damageLevel] === undefined ? 'none' : input.damageLevel;
    const baseValue = prop?.replacementValue || item.deposit;
    const compensationAmount = Math.min(
      item.depositAmount,
      Math.round(baseValue * item.quantity * damageRatios[damageLevel])
    );
    compensationTotal += compensationAmount;

    if (prop) {
      prop.stockAvailable += item.quantity;
      prop.stockAvailable = Math.min(prop.stockAvailable, prop.stockTotal);
      prop.status = prop.stockAvailable > 0 ? 'available' : 'rented_out';
      if (String(input.returnCondition || '').trim()) {
        prop.conditionNote = String(input.returnCondition).trim();
      }
    }

    return {
      ...item,
      damageLevel,
      compensationAmount,
      returnCondition: String(input.returnCondition || '').trim()
    };
  });

  rental.status = 'returned';
  rental.compensationTotal = compensationTotal;
  rental.paidTotal = toNumber(payload.paidTotal || 0, 'paidTotal');
  rental.returnedAt = new Date().toISOString();
  return rental;
}

async function handleApi(req, res, pathname) {
  const store = await readStore();
  const method = req.method || 'GET';

  if (method === 'GET' && pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, name: 'rw-proprent' });
  }
  if (method === 'GET' && pathname === '/api/summary') {
    return sendJson(res, 200, getSummary(store));
  }
  if (method === 'GET' && pathname === '/api/props') {
    return sendJson(res, 200, store.props);
  }
  if (method === 'POST' && pathname === '/api/props') {
    const prop = createProp(store, await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, prop);
  }
  if (method === 'GET' && pathname === '/api/crews') {
    return sendJson(res, 200, store.crews.map((crew) => enrichCrew(crew, store.rentals)));
  }
  if (method === 'POST' && pathname === '/api/crews') {
    const crew = createCrew(store, await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, enrichCrew(crew, store.rentals));
  }
  const crewMatch = pathname.match(/^\/api\/crews\/([^/]+)$/);
  if (crewMatch) {
    const crewId = crewMatch[1];
    if (method === 'GET') {
      const crew = store.crews.find((item) => item.id === crewId);
      if (!crew) {
        throw notFound('剧组档案不存在');
      }
      return sendJson(res, 200, enrichCrewDetail(crew, store.rentals, store.props));
    }
    if (method === 'PUT') {
      const crew = updateCrew(store, crewId, await readBody(req));
      await writeStore(store);
      return sendJson(res, 200, enrichCrew(crew, store.rentals));
    }
    if (method === 'DELETE') {
      deleteCrew(store, crewId);
      await writeStore(store);
      return sendJson(res, 200, { success: true });
    }
  }
  if (method === 'GET' && pathname === '/api/rentals') {
    return sendJson(res, 200, store.rentals.map((rental) => enrichRental(rental, store.props)));
  }
  if (method === 'POST' && pathname === '/api/rentals') {
    const rental = createRental(store, await readBody(req));
    await writeStore(store);
    return sendJson(res, 201, enrichRental(rental, store.props));
  }

  const returnMatch = pathname.match(/^\/api\/rentals\/([^/]+)\/return$/);
  if (method === 'POST' && returnMatch) {
    const rental = returnRental(store, returnMatch[1], await readBody(req));
    await writeStore(store);
    return sendJson(res, 200, enrichRental(rental, store.props));
  }

  throw notFound('接口不存在');
}

async function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const filePath = path.normalize(path.join(frontendRoot, safePath));
  if (!filePath.startsWith(frontendRoot)) {
    throw notFound('文件不存在');
  }

  const info = await stat(filePath).catch(() => null);
  if (!info || !info.isFile()) {
    throw notFound('文件不存在');
  }

  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
  createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url.pathname);
      return;
    }
    await serveStatic(req, res, decodeURIComponent(url.pathname));
  } catch (error) {
    const statusCode = error.statusCode || 500;
    sendJson(res, statusCode, {
      message: error.message || '服务异常',
      details: error.details || undefined
    });
  }
});

server.listen(port, () => {
  console.log(`rw-proprent is running at http://localhost:${port}`);
});
