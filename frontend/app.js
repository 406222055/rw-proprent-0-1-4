const moneyFormatter = new Intl.NumberFormat('zh-CN', {
  style: 'currency',
  currency: 'CNY',
  maximumFractionDigits: 0
});

const state = {
  crews: [],
  props: [],
  rentals: [],
  summary: {},
  editingCrewId: null,
  currentCrewDetail: null
};

const damageLabels = {
  none: '无损',
  minor: '轻微磨损',
  moderate: '中度损坏',
  severe: '严重损坏',
  lost: '丢失'
};

const api = {
  async get(path) {
    const response = await fetch(path);
    return parseResponse(response);
  },
  async post(path, payload) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return parseResponse(response);
  },
  async put(path, payload) {
    const response = await fetch(path, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    return parseResponse(response);
  },
  async delete(path) {
    const response = await fetch(path, {
      method: 'DELETE'
    });
    return parseResponse(response);
  }
};

async function parseResponse(response) {
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.message || '请求失败');
  }
  return data;
}

function money(value) {
  return moneyFormatter.format(Number(value || 0));
}

function toast(message) {
  const target = document.querySelector('#toast');
  target.textContent = message;
  target.classList.add('show');
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => target.classList.remove('show'), 2400);
}

async function loadData() {
  const [summary, crews, props, rentals] = await Promise.all([
    api.get('/api/summary'),
    api.get('/api/crews'),
    api.get('/api/props'),
    api.get('/api/rentals')
  ]);
  state.summary = summary;
  state.crews = crews;
  state.props = props;
  state.rentals = rentals;
  renderAll();
}

function renderAll() {
  renderSummary();
  renderActiveRentals();
  renderStockAlerts();
  renderCrews();
  renderCrewSelect();
  renderProps();
  renderRentalPicker();
  renderRentals();
  renderReturns();
}

function renderSummary() {
  const cards = [
    ['道具种类', state.summary.propCount],
    ['可租库存', state.summary.availableUnits],
    ['租借中订单', state.summary.activeRentalCount],
    ['待收赔付', money(state.summary.compensationReceivable)]
  ];
  document.querySelector('#summaryCards').innerHTML = cards
    .map(([label, value]) => `<article class="metric"><span>${label}</span><strong>${value}</strong></article>`)
    .join('');
}

function renderActiveRentals() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#activeRentalRows').innerHTML = active.length
    ? active
        .map(
          (rental) => `
          <tr>
            <td>${rental.orderNo}</td>
            <td>${rental.crewName}</td>
            <td>${rental.sceneName}</td>
            <td>${money(rental.rentTotal)}</td>
            <td>${money(rental.depositTotal)}</td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="5" class="empty">暂无待归还订单</td></tr>';
}

function renderStockAlerts() {
  const alerts = state.props.filter((prop) => prop.stockAvailable <= Math.max(1, Math.floor(prop.stockTotal * 0.25)));
  document.querySelector('#stockAlerts').innerHTML = alerts.length
    ? alerts
        .map(
          (prop) => `
          <article class="alert-item">
            <strong>${prop.name}</strong>
            <div class="meta">可租 ${prop.stockAvailable} / 总库存 ${prop.stockTotal}，编号 ${prop.code}</div>
          </article>`
        )
        .join('')
    : '<div class="empty">库存状态正常</div>';
}

function renderProps() {
  document.querySelector('#propCards').innerHTML = state.props
    .map(
      (prop) => `
      <article class="prop-card">
        <header>
          <div>
            <strong>${prop.name}</strong>
            <div class="meta">${prop.code} · ${prop.category}</div>
          </div>
          <span class="tag ${prop.stockAvailable === 0 ? 'danger' : ''}">可租 ${prop.stockAvailable}/${prop.stockTotal}</span>
        </header>
        <div class="line-list">
          <span>日租金 <span class="money">${money(prop.dailyRate)}</span>，押金 <span class="money">${money(prop.deposit)}</span></span>
          <span>替换价 ${money(prop.replacementValue)}</span>
          <span>${prop.conditionNote || '暂无成色备注'}</span>
        </div>
      </article>`
    )
    .join('');
}

function renderRentalPicker() {
  const availableProps = state.props.filter((prop) => prop.stockAvailable > 0);
  document.querySelector('#rentalPropPicker').innerHTML = availableProps.length
    ? availableProps
        .map(
          (prop) => `
        <label class="picker-item">
          <span>
            <strong>${prop.name}</strong>
            <span class="meta">${prop.code} · ${money(prop.dailyRate)}/天 · 可租 ${prop.stockAvailable}</span>
          </span>
          <input type="number" min="0" max="${prop.stockAvailable}" value="0" data-prop-id="${prop.id}" />
        </label>`
        )
        .join('')
    : '<div class="empty">暂无可租道具</div>';
}

function renderRentals() {
  document.querySelector('#rentalCards').innerHTML = state.rentals.length
    ? state.rentals
        .map(
          (rental) => `
      <article class="rental-card">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · ${rental.sceneName}</div>
          </div>
          <span class="tag ${rental.status === 'returned' ? '' : 'warn'}">${rental.status === 'returned' ? '已归还' : '租借中'}</span>
        </header>
        <div class="line-list">
          <span>${rental.startDate} 至 ${rental.endDate}</span>
          <span>${rental.items.map((item) => `${item.propName} x${item.quantity}`).join('，')}</span>
          <span>租金 <span class="money">${money(rental.rentTotal)}</span>，押金 <span class="money">${money(rental.depositTotal)}</span>，赔付 <span class="money">${money(rental.compensationTotal)}</span></span>
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无租赁单</div>';
}

function renderReturns() {
  const active = state.rentals.filter((rental) => rental.status === 'rented');
  document.querySelector('#returnCards').innerHTML = active.length
    ? active
        .map(
          (rental) => `
      <form class="return-card" data-rental-id="${rental.id}">
        <header>
          <div>
            <strong>${rental.orderNo}</strong>
            <div class="meta">${rental.crewName} · 押金 ${money(rental.depositTotal)}</div>
          </div>
          <span class="tag warn">待验损</span>
        </header>
        ${rental.items
          .map(
            (item) => `
          <div class="return-item" data-item-id="${item.id}">
            <div>
              <strong>${item.propName} x${item.quantity}</strong>
              <div class="meta">单项押金 ${money(item.depositAmount)}</div>
            </div>
            <label>损耗程度
              <select name="damageLevel">
                ${Object.entries(damageLabels)
                  .map(([value, label]) => `<option value="${value}">${label}</option>`)
                  .join('')}
              </select>
            </label>
            <label>归还备注<input name="returnCondition" placeholder="划痕、缺件或已清点" /></label>
          </div>`
          )
          .join('')}
        <div class="actions">
          <label>已收赔付款<input name="paidTotal" type="number" min="0" value="0" /></label>
          <button type="submit" class="primary-action">确认归还</button>
        </div>
      </form>`
        )
        .join('')
    : '<div class="empty">当前没有待归还订单</div>';

  document.querySelectorAll('.return-card').forEach((form) => {
    form.addEventListener('submit', handleReturnSubmit);
  });
}

function renderCrews() {
  document.querySelector('#crewCards').innerHTML = state.crews.length
    ? state.crews
        .map(
          (crew) => `
      <article class="crew-card ${crew.hasUnpaid ? 'has-unpaid' : ''}" data-crew-id="${crew.id}">
        ${crew.hasUnpaid ? '<div class="crew-alert"><span class="tag danger">⚠️ 有未结清赔付</span></div>' : ''}
        <header>
          <div>
            <strong>${crew.name}</strong>
            <div class="meta">${crew.contactName} ${crew.contactRole ? `· ${crew.contactRole}` : ''}</div>
            <div class="meta">${crew.contactPhone}</div>
          </div>
          <span class="tag ${crew.activeRentalCount > 0 ? 'warn' : ''}">
            ${crew.activeRentalCount > 0 ? `租借中 ${crew.activeRentalCount}` : '无活动订单'}
          </span>
        </header>
        <div class="line-list">
          <span>累计租期 ${crew.rentalCount} 次</span>
          <span>租金合计 <span class="money">${money(crew.rentTotal)}</span></span>
          <span>赔付合计 <span class="money">${money(crew.compensationTotal)}</span>，已收 <span class="money">${money(crew.paidTotal)}</span></span>
          ${crew.depositHeld > 0 ? `<span>在押押金 <span class="money">${money(crew.depositHeld)}</span></span>` : ''}
          ${crew.note ? `<span>备注：${crew.note}</span>` : ''}
        </div>
        <div class="card-actions">
          <button type="button" class="secondary-action" data-action="view">查看详情</button>
          <button type="button" class="secondary-action" data-action="edit">编辑</button>
          <button type="button" class="danger-action" data-action="delete">删除</button>
        </div>
      </article>`
        )
        .join('')
    : '<div class="empty">暂无剧组档案，可在左侧新建</div>';

  document.querySelectorAll('.crew-card').forEach((card) => {
    const crewId = card.dataset.crewId;
    card.querySelector('[data-action="view"]').addEventListener('click', () => openCrewDetail(crewId));
    card.querySelector('[data-action="edit"]').addEventListener('click', () => editCrew(crewId));
    card.querySelector('[data-action="delete"]').addEventListener('click', () => deleteCrew(crewId));
  });
}

function renderCrewSelect() {
  const select = document.querySelector('#crewSelect');
  if (!select) return;
  select.innerHTML = '<option value="">请选择剧组...</option>' +
    state.crews
      .map((crew) => `<option value="${crew.id}">${crew.name} - ${crew.contactName} (${crew.contactPhone})</option>`)
      .join('');
}

async function openCrewDetail(crewId) {
  try {
    const detail = await api.get(`/api/crews/${crewId}`);
    state.currentCrewDetail = detail;
    renderCrewDetail();
    document.querySelector('#crewDetailModal').classList.add('show');
  } catch (error) {
    toast(error.message);
  }
}

function renderCrewDetail() {
  const crew = state.currentCrewDetail;
  if (!crew) return;

  document.querySelector('#crewDetailTitle').textContent = crew.name;

  const unpaidSection = crew.hasUnpaid
    ? `<div class="crew-warning-banner">
        <strong>⚠️ 预警：存在未结清赔付欠款</strong>
        <span>待收金额：<span class="money">${money(crew.unpaidCompensation)}</span></span>
      </div>`
    : '';

  const statsHtml = `
    <div class="detail-stats">
      <div class="detail-stat">
        <span>累计租期</span>
        <strong>${crew.rentalCount} 次</strong>
      </div>
      <div class="detail-stat">
        <span>进行中</span>
        <strong>${crew.activeRentalCount} 单</strong>
      </div>
      <div class="detail-stat">
        <span>租金合计</span>
        <strong class="money">${money(crew.rentTotal)}</strong>
      </div>
      <div class="detail-stat">
        <span>赔付合计</span>
        <strong class="money">${money(crew.compensationTotal)}</strong>
      </div>
      <div class="detail-stat">
        <span>已收赔付</span>
        <strong class="money">${money(crew.paidTotal)}</strong>
      </div>
      <div class="detail-stat">
        <span>在押押金</span>
        <strong class="money">${money(crew.depositHeld)}</strong>
      </div>
    </div>
  `;

  const contactHtml = `
    <div class="detail-section">
      <h3>联系人信息</h3>
      <div class="contact-info">
        <p><strong>联系人：</strong>${crew.contactName} ${crew.contactRole ? `(${crew.contactRole})` : ''}</p>
        <p><strong>联系电话：</strong>${crew.contactPhone}</p>
        ${crew.note ? `<p><strong>备注：</strong>${crew.note}</p>` : ''}
      </div>
    </div>
  `;

  const rentalsHtml = `
    <div class="detail-section">
      <h3>历史租赁记录</h3>
      ${crew.rentals.length
        ? `<div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>单号</th>
                  <th>租期</th>
                  <th>场景</th>
                  <th>状态</th>
                  <th>租金</th>
                  <th>押金</th>
                  <th>赔付</th>
                </tr>
              </thead>
              <tbody>
                ${crew.rentals
                  .map(
                    (rental) => `
                  <tr>
                    <td>${rental.orderNo}</td>
                    <td>${rental.startDate}<br/>至 ${rental.endDate}</td>
                    <td>${rental.sceneName}</td>
                    <td><span class="tag ${rental.status === 'returned' ? '' : 'warn'}">${rental.status === 'returned' ? '已归还' : '租借中'}</span></td>
                    <td class="money">${money(rental.rentTotal)}</td>
                    <td class="money">${money(rental.depositTotal)}</td>
                    <td class="money">${money(rental.compensationTotal)}</td>
                  </tr>
                `
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
        : '<div class="empty">暂无租赁记录</div>'}
    </div>
  `;

  document.querySelector('#crewDetailBody').innerHTML = unpaidSection + statsHtml + contactHtml + rentalsHtml;
}

function editCrew(crewId) {
  const crew = state.crews.find((c) => c.id === crewId);
  if (!crew) return;

  state.editingCrewId = crewId;
  document.querySelector('#crewFormTitle').textContent = '编辑剧组档案';
  document.querySelector('#crewResetBtn').style.display = 'inline-block';

  const form = document.querySelector('#crewForm');
  form.elements.id.value = crew.id;
  form.elements.name.value = crew.name;
  form.elements.contactName.value = crew.contactName;
  form.elements.contactPhone.value = crew.contactPhone;
  form.elements.contactRole.value = crew.contactRole || '';
  form.elements.note.value = crew.note || '';

  document.querySelector('#crews').scrollTop = 0;
}

function resetCrewForm() {
  state.editingCrewId = null;
  document.querySelector('#crewFormTitle').textContent = '新建剧组档案';
  document.querySelector('#crewResetBtn').style.display = 'none';
  document.querySelector('#crewForm').reset();
}

async function handleCrewSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = formDataToObject(form);

  try {
    if (state.editingCrewId) {
      await api.put(`/api/crews/${state.editingCrewId}`, payload);
      toast('剧组档案已更新');
    } else {
      await api.post('/api/crews', payload);
      toast('剧组档案已创建');
    }
    resetCrewForm();
    await loadData();
  } catch (error) {
    toast(error.message);
  }
}

async function deleteCrew(crewId) {
  const crew = state.crews.find((c) => c.id === crewId);
  if (!crew) return;

  if (!confirm(`确定要删除剧组「${crew.name}」吗？删除前会自动校验是否存在未结清或进行中的订单。`)) {
    return;
  }

  try {
    await api.delete(`/api/crews/${crewId}`);
    toast('剧组档案已删除');
    if (state.currentCrewDetail && state.currentCrewDetail.id === crewId) {
      document.querySelector('#crewDetailModal').classList.remove('show');
    }
    await loadData();
  } catch (error) {
    toast(error.message);
  }
}

function bindNavigation() {
  document.querySelectorAll('.nav-item').forEach((button) => {
    button.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((item) => item.classList.remove('active'));
      document.querySelectorAll('.view').forEach((view) => view.classList.remove('active'));
      button.classList.add('active');
      document.querySelector(`#${button.dataset.view}`).classList.add('active');
    });
  });
}

function formDataToObject(form) {
  return Object.fromEntries(new FormData(form).entries());
}

async function handlePropSubmit(event) {
  event.preventDefault();
  const payload = formDataToObject(event.currentTarget);
  await api.post('/api/props', payload);
  event.currentTarget.reset();
  toast('道具已入库');
  await loadData();
}

async function handleRentalSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = formDataToObject(form);
  payload.items = [...document.querySelectorAll('#rentalPropPicker input')]
    .map((input) => ({ propId: input.dataset.propId, quantity: Number(input.value) }))
    .filter((item) => item.quantity > 0);

  if (payload.crewSource === 'select') {
    if (!payload.crewId) {
      toast('请选择剧组');
      return;
    }
    delete payload.crewName;
    delete payload.contactName;
    delete payload.contactPhone;
  } else {
    payload.createCrew = 'true';
    if (!payload.crewName || !payload.contactName || !payload.contactPhone) {
      toast('请填写完整的剧组信息');
      return;
    }
  }
  delete payload.crewSource;

  await api.post('/api/rentals', payload);
  form.reset();
  document.querySelector('.crew-source-toggle input[value="select"]').checked = true;
  toggleCrewSource();
  toast('租赁单已生成，库存已占用');
  await loadData();
}

function toggleCrewSource() {
  const source = document.querySelector('.crew-source-toggle input:checked').value;
  const selectGroup = document.querySelector('.crew-select-group');
  const newGroup = document.querySelector('.crew-new-group');

  if (source === 'select') {
    selectGroup.style.display = 'block';
    newGroup.style.display = 'none';
    newGroup.querySelectorAll('input').forEach((input) => input.removeAttribute('required'));
    selectGroup.querySelector('select').setAttribute('required', 'required');
  } else {
    selectGroup.style.display = 'none';
    newGroup.style.display = 'grid';
    newGroup.style.gridTemplateColumns = 'repeat(2, minmax(0, 1fr))';
    newGroup.style.gap = '14px';
    selectGroup.querySelector('select').removeAttribute('required');
    newGroup.querySelector('[name="crewName"]').setAttribute('required', 'required');
    newGroup.querySelector('[name="contactName"]').setAttribute('required', 'required');
    newGroup.querySelector('[name="contactPhone"]').setAttribute('required', 'required');
  }
}

async function handleReturnSubmit(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = {
    paidTotal: Number(new FormData(form).get('paidTotal') || 0),
    items: [...form.querySelectorAll('.return-item')].map((row) => ({
      itemId: row.dataset.itemId,
      damageLevel: row.querySelector('[name="damageLevel"]').value,
      returnCondition: row.querySelector('[name="returnCondition"]').value
    }))
  };

  await api.post(`/api/rentals/${form.dataset.rentalId}/return`, payload);
  toast('归还已确认，赔付金额已计算');
  await loadData();
}

function bindForms() {
  document.querySelector('#refreshBtn').addEventListener('click', loadData);
  document.querySelector('#propForm').addEventListener('submit', (event) => {
    handlePropSubmit(event).catch((error) => toast(error.message));
  });
  document.querySelector('#rentalForm').addEventListener('submit', (event) => {
    handleRentalSubmit(event).catch((error) => toast(error.message));
  });
  document.querySelector('#crewForm').addEventListener('submit', (event) => {
    handleCrewSubmit(event).catch((error) => toast(error.message));
  });
  document.querySelector('#crewResetBtn').addEventListener('click', resetCrewForm);
  document.querySelectorAll('.crew-source-toggle input').forEach((radio) => {
    radio.addEventListener('change', toggleCrewSource);
  });
  document.querySelector('#crewDetailClose').addEventListener('click', () => {
    document.querySelector('#crewDetailModal').classList.remove('show');
  });
  document.querySelector('#crewDetailModal').addEventListener('click', (event) => {
    if (event.target === event.currentTarget) {
      event.currentTarget.classList.remove('show');
    }
  });
}

bindNavigation();
bindForms();
loadData().catch((error) => toast(error.message));
