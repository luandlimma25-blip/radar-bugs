const STORAGE_KEY = "radar_bugs_v1";
const INTERVAL = 60;

let data = JSON.parse(localStorage.getItem(STORAGE_KEY) || "null") || {
  products: [],
  observations: {},
  alerts: [],
  history: []
};

let running = false;
let countdown = INTERVAL;
let intervalId = null;
let timerId = null;
let scanning = false;

const $ = id => document.getElementById(id);

function save() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function money(value) {
  return Number(value).toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL"
  });
}

function safe(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  })[char]);
}

function updateStats() {
  $("productCount").textContent = data.products.length;
  $("alertCount").textContent = data.alerts.length;
}

function renderProducts() {
  const container = $("products");

  if (!data.products.length) {
    container.innerHTML = '<p class="empty">Nenhum produto cadastrado.</p>';
    updateStats();
    return;
  }

  container.innerHTML = data.products.map(product => `
    <article class="product">
      <h3>${safe(product.query)}</h3>
      <p>Preço máximo: ${
        product.maxPrice ? money(product.maxPrice) : "Não definido"
      }</p>
      <p>Queda mínima: ${product.dropPercent}%</p>
      <div class="product-actions">
        <button class="secondary" data-action="toggle"
          data-id="${safe(product.id)}">
          ${product.active ? "Pausar" : "Ativar"}
        </button>
        <button class="secondary" data-action="delete"
          data-id="${safe(product.id)}">Excluir</button>
      </div>
    </article>
  `).join("");

  updateStats();
}

function renderAlerts() {
  const container = $("alerts");

  if (!data.alerts.length) {
    container.innerHTML = '<p class="empty">Nenhum alerta encontrado.</p>';
    updateStats();
    return;
  }

  container.innerHTML = data.alerts.slice(0, 50).map(alert => `
    <article class="alert">
      <h3>${safe(alert.title)}</h3>
      <p class="price">${money(alert.price)}</p>
      <p>Referência: ${money(alert.oldPrice)}</p>
      <p>${safe(alert.reason)}</p>
      <p>${new Date(alert.date).toLocaleString("pt-BR")}</p>
      <a href="${safe(alert.url)}" target="_blank"
         rel="noopener noreferrer">Ver anúncio no Mercado Livre</a>
    </article>
  `).join("");

  updateStats();
}

function renderHistory() {
  const container = $("history");

  if (!data.history.length) {
    container.innerHTML = '<p class="empty">O histórico aparecerá aqui.</p>';
    return;
  }

  container.innerHTML = data.history.slice(0, 30).map(item => `
    <div class="history-item">
      ${safe(item.message)}
      <br>${new Date(item.date).toLocaleString("pt-BR")}
    </div>
  `).join("");
}

function render() {
  renderProducts();
  renderAlerts();
  renderHistory();
}

function setStatus(text, active = false) {
  $("status").textContent = text;
  $("status").classList.toggle("active", active);
}

function updateTimer() {
  const minutes = Math.floor(countdown / 60);
  const seconds = countdown % 60;

  $("timer").textContent =
    String(minutes).padStart(2, "0") + ":" +
    String(seconds).padStart(2, "0");
}

function addProduct(event) {
  event.preventDefault();

  const query = $("query").value.trim();
  const maxPrice = Number($("maxPrice").value) || null;
  const dropPercent = Number($("dropPercent").value);

  if (!query || dropPercent < 1 || dropPercent > 90) {
    alert("Confira o nome do produto e o percentual de queda.");
    return;
  }

  data.products.push({
    id: crypto.randomUUID(),
    query,
    maxPrice,
    dropPercent,
    active: true
  });

  save();
  render();

  $("productForm").reset();
  $("dropPercent").value = 20;

  if (!running) startRadar();
}

function handleProductAction(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const product = data.products.find(
    item => item.id === button.dataset.id
  );

  if (!product) return;

  if (button.dataset.action === "toggle") {
    product.active = !product.active;
  }

  if (button.dataset.action === "delete") {
    if (!confirm("Deseja excluir este produto?")) return;
    data.products = data.products.filter(
      item => item.id !== product.id
    );
  }

  save();
  render();
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function searchMarket(query) {
  const url = new URL("https://api.mercadolibre.com/sites/MLB/search");

  url.searchParams.set("q", query);
  url.searchParams.set("limit", "30");

  const response = await fetch(url.toString());

  if (!response.ok) {
    throw new Error("Mercado Livre respondeu com erro HTTP " + response.status);
  }

  const result = await response.json();
  return result.results || [];
}

function median(values) {
  if (!values.length) return null;

  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);

  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function createAlert(product, item, oldPrice, reason) {
  const alreadyExists = data.alerts.some(alert =>
    alert.productId === product.id &&
    alert.itemId === item.id &&
    alert.price === item.price
  );

  if (alreadyExists) return;

  data.alerts.unshift({
    productId: product.id,
    itemId: item.id,
    title: item.title,
    price: item.price,
    oldPrice,
    reason,
    url: item.permalink,
    date: new Date().toISOString()
  });

  data.alerts = data.alerts.slice(0, 100);
}

async function scanProduct(product) {
  const results = await searchMarket(product.query);

  for (const item of results) {
    if (typeof item.price !== "number" || !item.id) continue;

    const key = product.id + "_" + item.id;

    if (!data.observations[key]) {
      data.observations[key] = [];
    }

    const observations = data.observations[key];

    const baseline = median(observations.slice(-10));

    const underMax = product.maxPrice !== null &&
      item.price <= product.maxPrice;

    const isDrop = baseline !== null &&
      item.price <= baseline * (1 - product.dropPercent / 100);

    if (underMax || isDrop) {
      const reference = baseline !== null
        ? baseline
        : product.maxPrice;

      createAlert(
        product,
        item,
        reference,
        underMax ? "Abaixo do preço máximo definido" : "Queda de preço detectada"
      );
    }

    observations.push(item.price);

    if (observations.length > 30) {
      observations.shift();
    }
  }
}

async function scanAll() {
  if (scanning || !running || document.hidden) return;

  scanning = true;
  setStatus("Verificando...", true);

  try {
    const activeProducts = data.products.filter(p => p.active);

    for (const product of activeProducts) {
      if (!running || document.hidden) break;

      try {
        await scanProduct(product);
      } catch (error) {
        data.history.unshift({
          message: `Erro em "${product.query}": ${error.message}`,
          date: new Date().toISOString()
        });
      }

      await delay(1000);
    }

    const now = new Date();

    data.history.unshift({
      message: `Varredura concluída: ${activeProducts.length} produto(s).`,
      date: now.toISOString()
    });

    data.history = data.history.slice(0, 100);

    save();
    render();

    $("lastScan").textContent =
      "Última verificação: " + now.toLocaleTimeString("pt-BR");

    if (activeProducts.length) {
      setStatus("Monitorando", true);
    } else {
      setStatus("Sem produtos ativos");
    }

  } finally {
    scanning = false;
  }
}

function startRadar() {
  if (running) return;

  if (!data.products.some(p => p.active)) {
    alert("Cadastre ou ative pelo menos um produto.");
    return;
  }

  running = true;
  countdown = INTERVAL;

  setStatus("Iniciando...", true);

  $("startBtn").disabled = true;
  $("stopBtn").disabled = false;

  scanAll();

  intervalId = setInterval(() => {
    if (document.hidden || !running) return;

    countdown--;

    if (countdown <= 0) {
      countdown = INTERVAL;
      scanAll();
    }

    updateTimer();
  }, 1000);

  updateTimer();
}

function stopRadar() {
  running = false;

  clearInterval(intervalId);
  clearInterval(timerId);

  $("startBtn").disabled = false;
  $("stopBtn").disabled = true;

  setStatus("Pausado");
}

document.addEventListener("visibilitychange", () => {
  if (!running) return;

  if (document.hidden) {
    setStatus("Pausado em segundo plano");
  } else {
    countdown = INTERVAL;
    scanAll();
  }
});

$("productForm").addEventListener("submit", addProduct);
$("products").addEventListener("click", handleProductAction);
$("startBtn").addEventListener("click", startRadar);
$("stopBtn").addEventListener("click", stopRadar);

$("scanBtn").addEventListener("click", () => {
  if (!running) {
    startRadar();
  } else {
    scanAll();
  }
});

$("stopBtn").disabled = true;

render();
updateTimer();

// Ao abrir a página, retoma automaticamente se houver produtos ativos.
if (data.products.some(product => product.active)) {
  startRadar();
}