const STORAGE_KEYS = {
  cart: "shopeasy-cart-v1",
  wishlist: "shopeasy-wishlist-v1",
  catalog: "shopeasy-catalog-v1",
  orders: "shopeasy-demo-orders-v1",
  profile: "shopeasy-demo-profile-v1"
};
const productGrid = document.querySelector(".product-grid");
const searchInput = document.querySelector("#product-search");
const categoryTabs = [...document.querySelectorAll(".product-tab")];
const collectionTabs = [...document.querySelectorAll(".collection-tab")];
const resultLabel = document.querySelector(".result-label");
const emptyResults = document.querySelector(".no-results");
const cartCount = document.querySelector(".cart-count");
const wishlistCount = document.querySelector(".wishlist-count");
const drawer = document.querySelector(".side-drawer");
const drawerBackdrop = document.querySelector(".drawer-backdrop");
const drawerBody = document.querySelector(".drawer-body");
const drawerTitle = document.querySelector(".drawer-title");
const drawerSubtotal = document.querySelector(".drawer-subtotal strong");
const shippingNote = document.querySelector(".shipping-note");
const checkoutButton = document.querySelector(".checkout-button");
const dialog = document.querySelector(".account-dialog");
const dialogBackdrop = document.querySelector(".dialog-backdrop");
const productDialog = document.querySelector(".product-dialog");
const toast = document.querySelector(".toast-message");

const categoryNames = { electronics: "Electronics", fashion: "Fashion", home: "Home & Living" };
const bundledImages = [
  "assets/images/watch.jpg",
  "assets/images/earbuds.jpg",
  "assets/images/backpack.jpg",
  "assets/images/camera.jpg",
  "assets/images/plant.jpg"
];
const descriptionById = {
  watch: "A smart watch listing from the ShopEasy preview catalog. Confirm compatibility, included accessories, and specifications with the retailer.",
  earbuds: "Wireless earbuds shown in the ShopEasy preview catalog. Confirm connectivity, battery life, and included accessories with the retailer.",
  backpack: "A laptop backpack listing from the ShopEasy preview catalog. Confirm dimensions, materials, and device fit with the retailer.",
  camera: "A camera listing from the ShopEasy preview catalog. Confirm model, lens, condition, and included accessories with the retailer.",
  plant: "An indoor plant listing from the ShopEasy preview catalog. Confirm plant variety, size, and care requirements with the retailer."
};

const toastTimer = { id: 0 };
const cart = new Map();
const wishlist = new Set();
let activeCategory = "all";
let activeCollection = "all";
let drawerMode = "cart";
let lastFocusedElement;
let selectedProductId = null;
let selectedDetailQuantity = 1;
let products = [];
let defaultProducts = [];
let orders = [];
let profile = {};
let currentUser = null;
let adminUser = null;
let adminSummary = null;
let adminAnalytics = null;
let adminProducts = [];
let adminOrders = [];
let adminCustomers = [];
let adminPayments = [];
let adminCategories = [];
let adminNotifications = [];
let serverAvailable = false;
let visitorTrackingErrorShown = false;

const formatPrice = amount => `$${Number(amount || 0).toFixed(2)}`;
const moneyInCents = amount => Math.round(Number(amount || 0) * 100);
const fromCents = amount => amount / 100;
const getProduct = id => products.find(product => product.id === id);
async function apiRequest(path, options = {}) {
  const headers = new Headers(options.headers || {});
  const request = { ...options, headers, credentials: "same-origin", cache: "no-store" };
  if (Object.prototype.hasOwnProperty.call(options, "body")) {
    headers.set("Content-Type", "application/json");
    request.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, request);
  let result = {};
  try {
    result = await response.json();
  } catch (error) {
    if (response.ok) throw new Error("The ShopEasy server returned an invalid response.");
  }
  if (!response.ok) throw new Error(result.error || `ShopEasy request failed (${response.status}).`);
  return result;
}
const escapeHTML = value => String(value).replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
})[character]);

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("visible");
  window.clearTimeout(toastTimer.id);
  toastTimer.id = window.setTimeout(() => toast.classList.remove("visible"), 4200);
}

function readStorage(key, fallback) {
  try {
    const stored = localStorage.getItem(key);
    return stored === null ? fallback : JSON.parse(stored);
  } catch (error) {
    showToast("Saved data could not be read. You can continue in this browser session.");
    return fallback;
  }
}

function persistStorage(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    showToast("Your browser could not save this change. Check its storage settings.");
    return false;
  }
}

function readInitialCatalog() {
  const cards = [...document.querySelectorAll(".product-card")];
  return cards.map((card, index) => {
    const ratingText = card.querySelector(".product-rating b")?.textContent || "0";
    const reviewText = card.querySelector(".product-rating small")?.textContent || "";
    const badge = card.querySelector(".product-badge");
    return {
      id: card.dataset.productId,
      name: card.querySelector("h3").textContent.trim(),
      category: card.dataset.category,
      price: Number(card.querySelector(".price strong").textContent.replace(/[^0-9.]/g, "")),
      compareAt: Number(card.querySelector(".price del").textContent.replace(/[^0-9.]/g, "")),
      image: card.querySelector(".product-image").getAttribute("src"),
      imageAlt: card.querySelector(".product-image").alt,
      collections: (card.dataset.collections || "").split(/\s+/).filter(Boolean),
      rating: Number(ratingText) || 0,
      reviewCount: Number((reviewText.match(/\d+/) || [0])[0]),
      badge: badge?.textContent.trim() || "",
      badgeClass: badge?.className.replace("product-badge", "").trim() || "badge-blue",
      description: descriptionById[card.dataset.productId] || "A product listing from the ShopEasy preview catalog. Confirm specifications with the retailer.",
      createdAt: index
    };
  });
}

function validProduct(product) {
  return Boolean(product && typeof product.id === "string" && /^[a-z0-9-]+$/.test(product.id)
    && typeof product.name === "string" && product.name.trim()
    && Object.prototype.hasOwnProperty.call(categoryNames, product.category)
    && Number.isFinite(Number(product.price)) && Number(product.price) > 0
    && Number.isFinite(Number(product.compareAt)) && Number(product.compareAt) >= 0
    && bundledImages.includes(product.image)
    && Array.isArray(product.collections) && product.collections.every(collection => typeof collection === "string"));
}

function validOrder(order) {
  return Boolean(order && typeof order.id === "string" && !Number.isNaN(Date.parse(order.createdAt))
    && order.customer && typeof order.customer.name === "string" && typeof order.customer.email === "string"
    && Array.isArray(order.items) && order.items.length > 0
    && order.items.every(item => item && typeof item.name === "string" && Number.isFinite(Number(item.price)) && Number.isInteger(item.quantity) && item.quantity > 0)
    && Number.isFinite(Number(order.total)) && Number(order.total) >= 0);
}

function loadPersistentState() {
  if (!defaultProducts.length) defaultProducts = readInitialCatalog();
  products = [...defaultProducts];

  const savedCart = readStorage(STORAGE_KEYS.cart, []);
  const savedWishlist = readStorage(STORAGE_KEYS.wishlist, []);

  if (Array.isArray(savedCart)) {
    savedCart.forEach(entry => {
      const product = getProduct(entry && entry.id);
      if (product && Number.isInteger(entry.quantity) && entry.quantity > 0) {
        cart.set(product.id, { ...product, quantity: entry.quantity });
      }
    });
    if (savedCart.length !== cart.size && savedCart.length) showToast("Some invalid or unavailable cart items were skipped.");
  } else {
    showToast("Saved cart data was invalid and has been reset.");
  }

  if (Array.isArray(savedWishlist)) {
    savedWishlist.forEach(id => {
      if (getProduct(id)) wishlist.add(id);
    });
    if (savedWishlist.length !== wishlist.size && savedWishlist.length) showToast("Some unavailable wishlist items were skipped.");
  } else {
    showToast("Saved wishlist data was invalid and has been reset.");
  }

  orders = [];
  profile = {};
}

function saveCart() {
  return persistStorage(STORAGE_KEYS.cart, [...cart.values()].map(item => ({ id: item.id, quantity: item.quantity })));
}

function saveWishlist() {
  return persistStorage(STORAGE_KEYS.wishlist, [...wishlist]);
}

function saveCatalog() {
  return true;
}

async function loadStorefrontFromServer() {
  try {
    const [productResult, categoryResult] = await Promise.all([
      apiRequest("/api/products"),
      apiRequest("/api/categories")
    ]);
    serverAvailable = true;
    Object.keys(categoryNames).forEach(key => delete categoryNames[key]);
    categoryResult.categories.forEach(category => { categoryNames[category.slug] = category.name; });
    const savedQuantities = new Map([...cart].map(([id, item]) => [id, item.quantity]));
    products = productResult.products.map(product => ({
      ...product,
      imageAlt: product.name,
      collections: product.featured ? ["trending", "best-sellers"] : [],
      rating: 0,
      reviewCount: 0,
      badge: product.stock === 0 ? "Out of stock" : "",
      badgeClass: product.stock === 0 ? "badge-orange" : "badge-blue",
      createdAt: Date.parse(product.createdAt || "") || Date.now()
    }));
    cart.clear();
    products.forEach(product => {
      const quantity = savedQuantities.get(product.id);
      if (quantity) cart.set(product.id, { ...product, quantity });
    });
    productGrid.innerHTML = products.map(productCardMarkup).join("");
    renderAll();
  } catch (error) {
    serverAvailable = false;
    showToast(`Store server unavailable: ${error.message} Start the app with python server.py.`);
  }
}

function analyticsPagePath() {
  const route = decodeURIComponent(window.location.hash.slice(1).split("/")[0] || "home");
  if (["admin", "admin-login", "dashboard", "checkout", "order-success"].includes(route)) return null;
  if (route === "product") return "/product";
  if (["cart", "wishlist"].includes(route)) return `/${route}`;
  if (["home", "products", "categories", "deals", "about", "contact"].includes(route)) return route === "home" ? "/" : `/${route}`;
  return "/";
}

function trackVisitorPage() {
  const path = analyticsPagePath();
  if (!path || !serverAvailable) return;
  apiRequest("/api/visitors/page", { method: "POST", body: { path } }).catch(error => {
    if (visitorTrackingErrorShown) return;
    visitorTrackingErrorShown = true;
    showToast(`Anonymous visitor tracking is unavailable: ${error.message}`);
  });
}

function categoryLabel(category) {
  return categoryNames[category] || "Other";
}

function productCardMarkup(product) {
  const safeName = escapeHTML(product.name);
  const isSaved = wishlist.has(product.id);
  const badgeMarkup = product.badge
    ? `<span class="product-badge ${escapeHTML(product.badgeClass || "badge-blue")}">${escapeHTML(product.badge)}</span>` : "";
  const ratingMarkup = Number(product.rating) > 0
    ? `<div class="product-rating"><span aria-hidden="true">★★★★★</span><b>${Number(product.rating).toFixed(1)}</b><small>${Number(product.reviewCount) || 0} sample reviews</small></div>`
    : `<div class="product-rating"><small>No preview rating</small></div>`;
  const compareMarkup = Number(product.compareAt) > Number(product.price)
    ? `<del>${formatPrice(product.compareAt)}</del>` : "";
  const unavailable = Number.isFinite(Number(product.stock)) && Number(product.stock) < 1;
  return `<article class="product-card" data-product-id="${escapeHTML(product.id)}" data-category="${escapeHTML(product.category)}" data-collections="${escapeHTML(product.collections.join(" "))}">
    <div class="product-image-wrap"><img class="product-image" src="${escapeHTML(product.image)}" alt="${escapeHTML(product.imageAlt || product.name)}" loading="lazy">${badgeMarkup}<button class="wishlist-button" type="button" aria-label="${isSaved ? "Remove" : "Add"} ${safeName} ${isSaved ? "from" : "to"} wishlist" aria-pressed="${isSaved}"><svg aria-hidden="true"><use href="assets/icons/icons.svg#heart"></use></svg></button></div>
    <div class="product-info"><span class="product-category">${escapeHTML(categoryLabel(product.category).toUpperCase())}</span><h3>${safeName}</h3>${ratingMarkup}<div class="product-bottom"><div class="price"><strong>${formatPrice(product.price)}</strong>${compareMarkup}</div><button class="add-cart-button" type="button" aria-label="${unavailable ? `${safeName} is out of stock` : `Add ${safeName} to cart`}" ${unavailable ? "disabled" : ""}><svg aria-hidden="true"><use href="assets/icons/icons.svg#cart"></use></svg><span>${unavailable ? "Out of stock" : "Add to cart"}</span></button></div><button class="product-details-button" type="button">View product details</button></div>
  </article>`;
}

function saveFilterHeading() {
  const headings = {
    all: "Featured products",
    trending: "Trending products",
    "best-sellers": "Best-selling products",
    "new-arrivals": "New arrivals",
    deals: "Special deals"
  };
  document.querySelector("#product-section-title").textContent = headings[activeCollection] || headings.all;
}

function renderProductList() {
  const query = searchInput.value.trim().toLowerCase();
  const minPrice = document.querySelector("#min-price").value;
  const maxPrice = document.querySelector("#max-price").value;
  const minimumRating = Number(document.querySelector("#minimum-rating").value);
  const sortBy = document.querySelector("#sort-products").value;
  const min = minPrice === "" ? 0 : Number(minPrice);
  const max = maxPrice === "" ? Infinity : Number(maxPrice);
  const invalidRange = min > max;
  const visibleProducts = products.filter(product => {
    const text = `${product.name} ${categoryLabel(product.category)}`.toLowerCase();
    return !invalidRange
      && (activeCategory === "all" || product.category === activeCategory)
      && (activeCollection === "all" || product.collections.includes(activeCollection))
      && text.includes(query)
      && Number(product.price) >= min
      && Number(product.price) <= max
      && Number(product.rating || 0) >= minimumRating;
  });

  if (sortBy === "price-low") visibleProducts.sort((a, b) => Number(a.price) - Number(b.price));
  if (sortBy === "price-high") visibleProducts.sort((a, b) => Number(b.price) - Number(a.price));
  if (sortBy === "newest") visibleProducts.sort((a, b) => {
    const newArrivalOrder = Number(b.collections.includes("new-arrivals")) - Number(a.collections.includes("new-arrivals"));
    return newArrivalOrder || Number(b.createdAt || 0) - Number(a.createdAt || 0);
  });

  productGrid.innerHTML = visibleProducts.map(productCardMarkup).join("");
  emptyResults.hidden = visibleProducts.length > 0;
  if (invalidRange) {
    emptyResults.querySelector("span").textContent = "Price range is invalid";
    emptyResults.querySelector("p").textContent = "Minimum price must not exceed maximum price.";
  } else {
    emptyResults.querySelector("span").textContent = "No products found";
    emptyResults.querySelector("p").textContent = "Try a different search or category.";
  }
  const hasFilters = Boolean(query || activeCategory !== "all" || activeCollection !== "all"
    || minPrice || maxPrice || minimumRating || sortBy !== "featured");
  resultLabel.textContent = hasFilters ? `${visibleProducts.length} of ${products.length} catalog products` : "";
  categoryTabs.forEach(tab => {
    const active = tab.dataset.category === activeCategory;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-pressed", String(active));
  });
  collectionTabs.forEach(tab => {
    const active = tab.dataset.collection === activeCollection;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-pressed", String(active));
  });
  saveFilterHeading();
}

function updateCounts() {
  const itemCount = [...cart.values()].reduce((total, item) => total + item.quantity, 0);
  cartCount.textContent = itemCount;
  wishlistCount.textContent = wishlist.size;
  const drawerItemCount = drawer.querySelector(".drawer-item-count");
  if (drawerItemCount) drawerItemCount.textContent = `(${drawerMode === "wishlist" ? wishlist.size : itemCount})`;
  cartCount.parentElement.setAttribute("aria-label", `Open shopping cart, ${itemCount} ${itemCount === 1 ? "item" : "items"}`);
  wishlistCount.parentElement.setAttribute("aria-label", `Open your wishlist, ${wishlist.size} saved ${wishlist.size === 1 ? "item" : "items"}`);
}

function syncWishlistButtons() {
  productGrid.querySelectorAll(".product-card").forEach(card => {
    const button = card.querySelector(".wishlist-button");
    const saved = wishlist.has(card.dataset.productId);
    const product = getProduct(card.dataset.productId);
    button.setAttribute("aria-pressed", String(saved));
    button.setAttribute("aria-label", `${saved ? "Remove" : "Add"} ${product.name} ${saved ? "from" : "to"} wishlist`);
  });
  if (selectedProductId) {
    const button = document.querySelector(".detail-wishlist-button");
    button.textContent = wishlist.has(selectedProductId) ? "Remove from wishlist" : "Save to wishlist";
  }
}

function subtotalCents() {
  return [...cart.values()].reduce((total, item) => total + moneyInCents(item.price) * item.quantity, 0);
}

function shippingCents(subtotal) {
  return 0;
}

function cartLinesMarkup() {
  return [...cart.values()].map(item => `
    <div class="cart-line" data-cart-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="">
      <div class="cart-line-info"><b>${escapeHTML(item.name)}</b><span>${formatPrice(item.price)}</span>
        <div class="quantity-control" aria-label="Quantity for ${escapeHTML(item.name)}">
          <button type="button" data-quantity="-1" aria-label="Decrease quantity">−</button><span>${item.quantity}</span><button type="button" data-quantity="1" aria-label="Increase quantity">+</button>
        </div>
      </div>
      <div class="cart-line-end"><span>${formatPrice(item.price * item.quantity)}</span><button class="remove-item" type="button" aria-label="Remove ${escapeHTML(item.name)} from cart"><svg aria-hidden="true"><use href="assets/icons/icons.svg#trash"></use></svg></button></div>
    </div>`).join("");
}

function renderCart() {
  drawerMode = "cart";
  drawer.querySelector(".drawer-footer").hidden = false;
  document.querySelector(".drawer-cart-page-button").hidden = false;
  document.querySelector(".drawer-wishlist-page-button").hidden = true;
  drawer.setAttribute("aria-label", "Shopping cart");
  drawerTitle.innerHTML = `Your cart <span class="drawer-item-count">(${[...cart.values()].reduce((total, item) => total + item.quantity, 0)})</span>`;
  drawerBody.innerHTML = cart.size ? cartLinesMarkup()
    : `<div class="empty-cart"><svg aria-hidden="true"><use href="assets/icons/icons.svg#cart"></use></svg><b>Your cart is waiting for a good find.</b><p>Add something you love and it’ll show up here.</p><a class="button button-secondary" href="#products">Continue shopping</a></div>`;
  const subtotal = subtotalCents();
  drawerSubtotal.textContent = formatPrice(fromCents(subtotal));
  shippingNote.textContent = subtotal ? "Shipping is not configured." : "Add an available item to your cart.";
  checkoutButton.disabled = cart.size === 0;
  checkoutButton.setAttribute("aria-label", cart.size ? `Continue to checkout, subtotal ${formatPrice(fromCents(subtotal))}` : "Checkout unavailable because your cart is empty");
  drawer.querySelector(".drawer-footer > p").textContent = cart.size
    ? "Demo estimate only. Taxes, inventory, and payment require a backend."
    : "Your total will show here when you add an item.";
  updateCounts();
}

function renderWishlistDrawer() {
  drawerMode = "wishlist";
  drawer.setAttribute("aria-label", "Your wishlist");
  drawerTitle.innerHTML = `Your wishlist <span class="drawer-item-count">(${wishlist.size})</span>`;
  const saved = products.filter(product => wishlist.has(product.id));
  drawerBody.innerHTML = saved.length ? saved.map(item => `
    <div class="cart-line" data-wishlist-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="">
      <div class="cart-line-info"><b>${escapeHTML(item.name)}</b><span>${formatPrice(item.price)}</span><button class="wishlist-add-cart" type="button" data-add-saved="${escapeHTML(item.id)}">Add to cart</button></div>
      <div class="cart-line-end"><button class="remove-item remove-saved" type="button" aria-label="Remove ${escapeHTML(item.name)} from wishlist"><svg aria-hidden="true"><use href="assets/icons/icons.svg#close"></use></svg></button></div>
    </div>`).join("")
    : `<div class="empty-cart"><svg aria-hidden="true"><use href="assets/icons/icons.svg#heart"></use></svg><b>Your wishlist is looking a little lonely.</b><p>Tap the heart on anything you love to save it here.</p></div>`;
  drawer.querySelector(".drawer-footer").hidden = true;
  document.querySelector(".drawer-cart-page-button").hidden = true;
  document.querySelector(".drawer-wishlist-page-button").hidden = false;
  updateCounts();
}

function openDrawer(mode = "cart") {
  if (mode === "wishlist") renderWishlistDrawer();
  else renderCart();
  drawerBackdrop.hidden = false;
  drawer.removeAttribute("inert");
  drawer.setAttribute("aria-hidden", "false");
  requestAnimationFrame(() => {
    drawer.classList.add("open");
    syncOverlayState();
  });
  drawer.querySelector(".drawer-close").focus();
}

function closeDrawer() {
  drawer.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  drawer.setAttribute("inert", "");
  drawerBackdrop.hidden = true;
  drawer.querySelector(".drawer-footer").hidden = false;
  syncOverlayState();
}

function syncOverlayState() {
  const drawerOpen = drawer.classList.contains("open");
  const accountOpen = dialog.classList.contains("open");
  const quickViewOpen = productDialog.classList.contains("open");
  document.body.classList.toggle("overlay-open", drawerOpen || accountOpen || quickViewOpen);
  dialogBackdrop.hidden = !accountOpen && !quickViewOpen;
}

function renderDetailPage(productId) {
  const product = getProduct(productId);
  if (!product) {
    showToast("That catalog item is no longer available.");
    navigateTo("home");
    return;
  }
  selectedProductId = product.id;
  selectedDetailQuantity = 1;
  document.querySelector("#detail-main-image").src = product.image;
  document.querySelector("#detail-main-image").alt = product.imageAlt || product.name;
  document.querySelector("#detail-breadcrumb").textContent = product.name;
  document.querySelector(".detail-category").textContent = categoryLabel(product.category).toUpperCase();
  document.querySelector("#detail-title").textContent = product.name;
  const discount = Number(product.compareAt) > Number(product.price)
    ? Math.round((1 - Number(product.price) / Number(product.compareAt)) * 100) : 0;
  document.querySelector(".detail-price").innerHTML = `<strong>${formatPrice(product.price)}</strong>${discount ? `<del>${formatPrice(product.compareAt)}</del><span class="discount-percent">${discount}% off · sample price</span>` : ""}`;
  document.querySelector(".detail-rating").innerHTML = Number(product.rating) > 0
    ? `<span class="stars" aria-label="Sample rating">${"★★★★★"}</span><b>${Number(product.rating).toFixed(1)}</b><span>Sample rating · ${Number(product.reviewCount) || 0} sample reviews</span>`
    : `<span>No preview rating is available for this item.</span>`;
  document.querySelector(".detail-description").textContent = product.description || "This preview listing does not include merchant-verified product specifications.";
  document.querySelector("#detail-quantity").textContent = selectedDetailQuantity;
  document.querySelector(".detail-add-button").disabled = Number.isFinite(Number(product.stock)) && Number(product.stock) < 1;
  document.querySelector(".detail-buy-button").disabled = Number.isFinite(Number(product.stock)) && Number(product.stock) < 1;
  document.querySelector("#detail-thumbnails").innerHTML = `<button type="button" class="detail-thumbnail active" aria-label="View product image"><img src="${escapeHTML(product.image)}" alt=""></button>`;
  document.querySelector("#related-product-grid").innerHTML = products.filter(item => item.id !== product.id).slice(0, 4).map(item => `<button class="related-product" type="button" data-open-product="${escapeHTML(item.id)}"><img src="${escapeHTML(item.image)}" alt=""><span><b>${escapeHTML(item.name)}</b><small>${formatPrice(item.price)}</small></span></button>`).join("");
  syncWishlistButtons();
}

function renderCartPage() {
  const lines = [...cart.values()];
  const subtotal = subtotalCents();
  const shipping = shippingCents(subtotal);
  document.querySelector("#cart-page-items").innerHTML = lines.length ? lines.map(item => `
    <article class="cart-page-item" data-cart-page-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="">
      <div><h3>${escapeHTML(item.name)}</h3><p>${formatPrice(item.price)} each</p><div class="quantity-control"><button type="button" data-page-quantity="-1" aria-label="Decrease ${escapeHTML(item.name)} quantity">−</button><span>${item.quantity}</span><button type="button" data-page-quantity="1" aria-label="Increase ${escapeHTML(item.name)} quantity">+</button></div></div>
      <div class="cart-page-line-total">${formatPrice(item.price * item.quantity)}</div>
      <div class="cart-page-item-actions"><span>Quantity: ${item.quantity}</span><button class="remove-item cart-page-remove" type="button">Remove item</button></div>
    </article>`).join("") : `<div class="empty-state"><b>Your cart is empty</b><p>Browse the preview catalog and add a find you like.</p><button class="button button-primary" type="button" data-navigate="home">Browse products</button></div>`;
  document.querySelector("#cart-page-subtotal").textContent = formatPrice(fromCents(subtotal));
  document.querySelector("#cart-page-shipping").textContent = "Not configured";
  document.querySelector("#cart-page-total").textContent = formatPrice(fromCents(subtotal + shipping));
  document.querySelector(".cart-checkout-button").disabled = cart.size === 0;
}

function renderWishlistPage() {
  const saved = products.filter(product => wishlist.has(product.id));
  document.querySelector("#wishlist-page-items").innerHTML = saved.length ? saved.map(item => `
    <article class="wishlist-page-card" data-wishlist-page-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.imageAlt || item.name)}" loading="lazy">
      <div><h2>${escapeHTML(item.name)}</h2><p>${formatPrice(item.price)}</p><button class="button button-primary wishlist-page-add" type="button" data-wishlist-add="${escapeHTML(item.id)}">Add to cart</button><button class="button button-secondary wishlist-page-remove" type="button" data-wishlist-remove="${escapeHTML(item.id)}">Remove</button></div>
    </article>`).join("") : `<div class="empty-state"><b>No saved products yet</b><p>Use a product heart to keep your favorite preview items here.</p><button class="button button-primary" type="button" data-navigate="home">Explore products</button></div>`;
}

function renderCheckout() {
  const subtotal = subtotalCents();
  const shipping = shippingCents(subtotal);
  document.querySelector("#checkout-items").innerHTML = cart.size
    ? [...cart.values()].map(item => `<div class="checkout-item"><span>${escapeHTML(item.name)} × ${item.quantity}</span><strong>${formatPrice(item.price * item.quantity)}</strong></div>`).join("")
    : `<div class="empty-state"><b>Your cart is empty</b><p>Add items before opening checkout.</p><button class="button button-secondary" type="button" data-navigate="home">Return to shop</button></div>`;
  document.querySelector("#checkout-subtotal").textContent = formatPrice(fromCents(subtotal));
  document.querySelector("#checkout-shipping").textContent = "Not configured";
  document.querySelector("#checkout-total").textContent = formatPrice(fromCents(subtotal + shipping));
  document.querySelector(".place-order-button").disabled = cart.size === 0;
  document.querySelector(".checkout-feedback").textContent = cart.size ? "" : "Add a product to your cart before placing a demo order.";
}

function renderDashboardOrders() {
  const target = document.querySelector("#dashboard-orders");
  if (!orders.length) {
    target.innerHTML = `<div class="empty-state"><b>No local demo orders</b><p>Orders created through the preview checkout will appear here. This is not a connected order history.</p></div>`;
    return;
  }
  target.innerHTML = `<table class="dashboard-orders-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Preview total</th><th>Status</th></tr></thead><tbody>${orders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(new Date(order.createdAt).toLocaleDateString())}</td><td>${order.items.reduce((sum, item) => sum + item.quantity, 0)}</td><td>${formatPrice(order.total)}</td><td><span class="order-status">Local demo</span></td></tr>`).join("")}</tbody></table>`;
}

function renderProfile() {
  const form = document.querySelector("#profile-form");
  ["name", "email", "phone"].forEach(name => { form.elements[name].value = profile[name] || ""; });
}

function renderAdminPage() {
  document.querySelector("#admin-product-count").textContent = products.length;
  document.querySelector("#admin-order-count").textContent = orders.length;
  const revenueCents = orders.reduce((sum, order) => sum + moneyInCents(order.total), 0);
  document.querySelector("#admin-revenue").textContent = formatPrice(fromCents(revenueCents));
  const recentOrders = orders.slice(0, 5);
  document.querySelector("#admin-recent-orders").innerHTML = recentOrders.length
    ? `<table class="admin-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Mode</th></tr></thead><tbody>${recentOrders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(order.customer.name)}</td><td>${formatPrice(order.total)}</td><td>Local demo</td></tr>`).join("")}</tbody></table>`
    : `<div class="empty-state"><b>No local demo orders</b><p>Real order data is not connected.</p></div>`;
  document.querySelector("#admin-product-list").innerHTML = `<div class="table-scroll"><table class="admin-product-table"><thead><tr><th>Image</th><th>Product</th><th>Category</th><th>Price</th><th>Local actions</th></tr></thead><tbody>${products.map(product => `<tr data-admin-product="${escapeHTML(product.id)}"><td><img src="${escapeHTML(product.image)}" alt=""></td><td>${escapeHTML(product.name)}</td><td>${escapeHTML(categoryLabel(product.category))}</td><td>${formatPrice(product.price)}</td><td><div class="admin-row-actions"><button type="button" data-edit-product="${escapeHTML(product.id)}">Edit</button><button class="delete-product-button" type="button" data-delete-product="${escapeHTML(product.id)}">Delete</button></div></td></tr>`).join("")}</tbody></table></div>`;
  renderSalesChart();
}

function renderSalesChart() {
  renderAdminBars("#sales-chart", adminAnalytics && adminAnalytics.salesByDay, "revenue", formatPrice);
}

function renderAdminBars(selector, rows, key, formatValue) {
  const target = document.querySelector(selector);
  if (!target) return;
  if (!rows || !rows.length) {
    target.innerHTML = `<p class="sales-chart-empty">No recorded data yet.</p>`;
    return;
  }
  const maximum = Math.max(1, ...rows.map(row => Number(row[key]) || 0));
  target.innerHTML = rows.map((row, index) => {
    const value = Number(row[key]) || 0;
    const height = Math.max(3, value / maximum * 96);
    const date = new Date(`${row.date}T12:00:00`);
    const label = rows.length > 10 && index % 5 !== 0 && index !== rows.length - 1
      ? "" : row.label || date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    return `<div class="sales-bar-group"><div class="sales-bar" style="height:${height}px" title="${escapeHTML(formatValue(value))}" aria-label="${escapeHTML(row.date)}: ${escapeHTML(formatValue(value))}"></div><span>${label}</span></div>`;
  }).join("");
}

function renderAdminPage() {
  if (!adminSummary) return;
  const values = {
    "metric-visitors": Number(adminSummary.visitors).toLocaleString(),
    "metric-users": Number(adminSummary.registeredUsers).toLocaleString(),
    "metric-active": Number(adminSummary.activeVisitors).toLocaleString(),
    "metric-products": Number(adminSummary.products).toLocaleString(),
    "metric-orders": Number(adminSummary.orders).toLocaleString(),
    "metric-pending": Number(adminSummary.orderStatuses.pending).toLocaleString(),
    "metric-confirmed": Number(adminSummary.orderStatuses.confirmed).toLocaleString(),
    "metric-shipped": Number(adminSummary.orderStatuses.shipped).toLocaleString(),
    "metric-delivered": Number(adminSummary.orderStatuses.delivered).toLocaleString(),
    "metric-cancelled": Number(adminSummary.orderStatuses.cancelled).toLocaleString(),
    "metric-revenue": formatPrice(adminSummary.revenue)
  };
  Object.entries(values).forEach(([id, value]) => { document.getElementById(id).textContent = value; });
  document.querySelector("#admin-notification-count").textContent = Number(adminSummary.pendingNotifications).toLocaleString();
  renderSalesChart();
  renderAdminBars("#visitor-chart", adminAnalytics && adminAnalytics.visitorsByDay, "visits", value => `${value} visits`);
  const recentOrders = adminOrders.slice(0, 5);
  document.querySelector("#admin-recent-orders").innerHTML = recentOrders.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th></tr></thead><tbody>${recentOrders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(order.customer.name)}</td><td>${formatPrice(order.total)}</td><td>${escapeHTML(order.paymentStatus)}</td><td>${escapeHTML(order.status)}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No orders yet</b><p>Orders placed through ShopEasy will appear here.</p></div>`;
  renderAdminAnalytics();
  renderAdminCustomers();
  renderAdminOrders();
  renderAdminPayments();
  renderAdminProducts();
  renderAdminCategories();
  renderAdminInventory();
  renderAdminNotifications();
}

function renderAdminAnalytics() {
  if (!adminAnalytics) return;
  document.querySelector("#analytics-today").textContent = Number(adminSummary.visitorsToday).toLocaleString();
  document.querySelector("#analytics-week").textContent = Number(adminSummary.visitorsThisWeek).toLocaleString();
  document.querySelector("#analytics-month").textContent = Number(adminSummary.visitorsThisMonth).toLocaleString();
  document.querySelector("#analytics-unique").textContent = Number(adminSummary.uniqueVisitors).toLocaleString();
  document.querySelector("#analytics-returning").textContent = Number(adminSummary.returningVisitors).toLocaleString();
  document.querySelector("#analytics-completed").textContent = Number(adminAnalytics.completedOrders).toLocaleString();
  document.querySelector("#analytics-aov").textContent = formatPrice(adminAnalytics.averageOrderValue);
  renderAdminBars("#visitor-week-chart", adminAnalytics.visitorsByWeek, "visits", value => `${value} visits`);
  renderAdminBars("#visitor-month-chart", adminAnalytics.visitorsByMonth, "visits", value => `${value} visits`);
  renderAdminBars("#sales-week-chart", adminAnalytics.salesByWeek, "revenue", formatPrice);
  renderAdminBars("#sales-month-chart", adminAnalytics.salesByMonth, "revenue", formatPrice);
  renderAdminBars("#yearly-sales-chart", adminAnalytics.yearlySales, "revenue", formatPrice);
  const table = (rows, headers, cells) => rows.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr>${headers.map(header => `<th>${header}</th>`).join("")}</tr></thead><tbody>${rows.map(row => `<tr>${cells(row).map(cell => `<td>${escapeHTML(String(cell))}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No recorded data yet</b></div>`;
  document.querySelector("#top-pages").innerHTML = table(adminAnalytics.topPages, ["Page", "Views", "Visitors"], row => [row.path, row.views, row.visitors]);
  document.querySelector("#best-sellers").innerHTML = table(adminAnalytics.bestSellers, ["Product", "Units", "Sales"], row => [row.name, row.quantity, formatPrice(row.sales)]);
  document.querySelector("#popular-categories").innerHTML = table(adminAnalytics.popularCategories, ["Category", "Units sold"], row => [row.name, row.quantity]);
  document.querySelector("#yearly-sales").innerHTML = table(adminAnalytics.yearlySales, ["Year", "Verified sales"], row => [row.year, formatPrice(row.revenue)]);
}

function renderAdminCustomers() {
  const target = document.querySelector("#admin-customers");
  if (!target) return;
  target.innerHTML = adminCustomers.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Customer</th><th>Email</th><th>Phone</th><th>Registered</th><th>Orders</th><th>Paid spend</th><th>Status</th><th>Actions</th></tr></thead><tbody>${adminCustomers.map(customer => `<tr><td>${escapeHTML(customer.name)}</td><td>${escapeHTML(customer.email)}</td><td>${escapeHTML(customer.phone || "—")}</td><td>${escapeHTML(new Date(customer.createdAt).toLocaleDateString())}</td><td>${customer.orders}</td><td>${formatPrice(customer.spending)}</td><td>${customer.active ? "Active" : "Inactive"}</td><td><button class="admin-action-button" type="button" data-customer-detail="${customer.id}">Details</button><button class="admin-action-button" type="button" data-customer-toggle="${customer.id}" data-active="${customer.active}">${customer.active ? "Deactivate" : "Activate"}</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No customers found</b><p>Try changing the search or status filter.</p></div>`;
}

function renderAdminOrders() {
  const target = document.querySelector("#admin-orders");
  if (!target) return;
  const statuses = ["pending", "confirmed", "processing", "shipped", "delivered", "cancelled", "returned"];
  target.innerHTML = adminOrders.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Order</th><th>Customer / contact</th><th>Items</th><th>Date</th><th>Total</th><th>Payment</th><th>Status / tracking</th><th>Update</th></tr></thead><tbody>${adminOrders.map(order => `<tr data-admin-order="${escapeHTML(order.id)}"><td><details><summary>${escapeHTML(order.id)}</summary><div class="order-detail-block"><b>Ship to</b><p>${escapeHTML(order.customer.address)}, ${escapeHTML(order.customer.city)} ${escapeHTML(order.customer.postalCode)}</p><b>Status history</b><ul>${order.history.map(event => `<li>${escapeHTML(new Date(event.created_at).toLocaleString())}: ${escapeHTML(event.status)} ${escapeHTML(event.note)}</li>`).join("")}</ul></div></details></td><td>${escapeHTML(order.customer.name)}<small>${escapeHTML(order.customer.email)} · ${escapeHTML(order.customer.phone)}</small></td><td>${order.items.map(item => `${escapeHTML(item.name)} × ${item.quantity}`).join("<br>")}</td><td>${escapeHTML(new Date(order.createdAt).toLocaleString())}</td><td>${formatPrice(order.total)}</td><td>${escapeHTML(order.paymentMethod)}<small>${escapeHTML(order.paymentStatus)}</small></td><td><select data-order-status aria-label="Status for ${escapeHTML(order.id)}">${statuses.map(status => `<option value="${status}" ${status === order.status ? "selected" : ""}>${status}</option>`).join("")}</select><input data-order-tracking aria-label="Tracking information" value="${escapeHTML(order.tracking)}" placeholder="Tracking number"></td><td><button class="admin-action-button" type="button" data-order-save>Save</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No orders found</b><p>New database orders will appear here.</p></div>`;
}

function renderAdminPayments() {
  const target = document.querySelector("#admin-payments");
  if (!target) return;
  target.innerHTML = adminPayments.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Method</th><th>Amount</th><th>Date</th><th>Status</th></tr></thead><tbody>${adminPayments.map(payment => `<tr><td>${escapeHTML(payment.orderId)}</td><td>${escapeHTML(payment.customer)}</td><td>${escapeHTML(payment.method)}</td><td>${formatPrice(payment.amount)}</td><td>${escapeHTML(new Date(payment.date).toLocaleString())}</td><td>${escapeHTML(payment.status)}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No payment records</b><p>Payment records are created when customers place orders.</p></div>`;
}

function renderAdminProducts() {
  const categorySelect = document.querySelector("#admin-product-form").elements.category;
  categorySelect.innerHTML = adminCategories.map(category => `<option value="${escapeHTML(category.slug)}">${escapeHTML(category.name)}</option>`).join("");
  document.querySelector("#admin-product-list").innerHTML = adminProducts.length
    ? `<div class="table-scroll"><table class="admin-product-table"><thead><tr><th>Image</th><th>Product</th><th>Category</th><th>Price</th><th>Stock</th><th>Actions</th></tr></thead><tbody>${adminProducts.map(product => `<tr data-admin-product="${escapeHTML(product.id)}"><td><img src="${escapeHTML(product.image)}" alt=""></td><td>${escapeHTML(product.name)}${product.active ? "" : " (archived)"}</td><td>${escapeHTML(categoryLabel(product.category))}</td><td>${formatPrice(product.price)}</td><td>${Number(product.stock) === 0 ? "Out of stock" : product.stock}</td><td><div class="admin-row-actions"><button type="button" data-edit-product="${escapeHTML(product.id)}">Edit</button><button class="delete-product-button" type="button" data-delete-product="${escapeHTML(product.id)}">Archive</button></div></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No products found</b></div>`;
}

function renderAdminCategories() {
  const target = document.querySelector("#admin-categories");
  if (!target) return;
  target.innerHTML = adminCategories.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Category</th><th>Products</th><th>Actions</th></tr></thead><tbody>${adminCategories.map(category => `<tr><td>${escapeHTML(category.name)}</td><td>${category.product_count}</td><td><button class="admin-action-button" type="button" data-delete-category="${escapeHTML(category.slug)}" ${category.product_count ? "disabled" : ""}>Delete</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No categories</b></div>`;
}

function renderAdminInventory() {
  const target = document.querySelector("#admin-inventory");
  if (!target) return;
  const inventory = adminProducts.filter(product => product.active);
  target.innerHTML = inventory.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Product</th><th>Category</th><th>Stock status</th><th>Quantity</th><th>Manage</th></tr></thead><tbody>${inventory.map(product => `<tr><td>${escapeHTML(product.name)}</td><td>${escapeHTML(categoryLabel(product.category))}</td><td>${product.stock === 0 ? "Out of stock" : product.stock < 5 ? "Low stock" : "In stock"}</td><td>${product.stock}</td><td><button class="admin-action-button" type="button" data-inventory-edit="${escapeHTML(product.id)}">Update stock</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No active products</b></div>`;
}

function renderAdminNotifications() {
  const target = document.querySelector("#admin-notifications");
  if (!target) return;
  target.innerHTML = adminNotifications.length
    ? `<div class="admin-notification-list">${adminNotifications.map(notification => `<article class="admin-notification ${notification.read_at ? "" : "unread"}"><div><b>${escapeHTML(notification.kind.replaceAll("_", " "))}</b><p>${escapeHTML(notification.message)}</p><small>${escapeHTML(new Date(notification.created_at).toLocaleString())}</small></div>${notification.read_at ? "" : `<button class="admin-action-button" type="button" data-notification-read="${notification.id}">Mark read</button>`}</article>`).join("")}</div>`
    : `<div class="empty-state"><b>No notifications</b><p>Customer registrations, orders and stock alerts will appear here.</p></div>`;
}

async function loadAdminData() {
  const [summary, analytics, customers, orderResult, payments, productResult, categories, notifications] = await Promise.all([
    apiRequest("/api/admin/summary"),
    apiRequest("/api/admin/analytics"),
    apiRequest("/api/admin/customers"),
    apiRequest("/api/admin/orders"),
    apiRequest("/api/admin/payments"),
    apiRequest("/api/admin/products"),
    apiRequest("/api/admin/categories"),
    apiRequest("/api/admin/notifications")
  ]);
  adminSummary = summary;
  adminAnalytics = analytics;
  adminCustomers = customers.customers;
  adminOrders = orderResult.orders;
  adminPayments = payments.payments;
  adminProducts = productResult.products;
  adminCategories = categories.categories;
  adminNotifications = notifications.notifications;
  document.querySelector("#admin-user-name").textContent = adminUser.name;
  renderAdminPage();
}

async function loadAdminCustomers() {
  const query = new URLSearchParams({
    q: document.querySelector("#customer-search").value,
    status: document.querySelector("#customer-filter").value
  });
  adminCustomers = (await apiRequest(`/api/admin/customers?${query}`)).customers;
  renderAdminCustomers();
}

async function loadAdminOrders() {
  const query = new URLSearchParams({
    q: document.querySelector("#order-search").value,
    status: document.querySelector("#order-filter").value
  });
  adminOrders = (await apiRequest(`/api/admin/orders?${query}`)).orders;
  renderAdminOrders();
}

function renderDashboardOrders() {
  const target = document.querySelector("#dashboard-orders");
  if (!target) return;
  if (!orders.length) {
    target.innerHTML = `<div class="empty-state"><b>No orders yet</b><p>Orders placed while signed in will appear here.</p></div>`;
    return;
  }
  target.innerHTML = `<div class="table-scroll"><table class="dashboard-orders-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Total</th><th>Status</th><th>Payment</th><th>Tracking</th><th></th></tr></thead><tbody>${orders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(new Date(order.createdAt).toLocaleDateString())}</td><td><details><summary>${order.items.reduce((sum, item) => sum + item.quantity, 0)} items</summary><ul>${order.items.map(item => `<li>${escapeHTML(item.name)} × ${item.quantity} · ${formatPrice(item.price)}</li>`).join("")}</ul><b>Updates</b><ul>${order.history.map(update => `<li>${escapeHTML(new Date(update.created_at).toLocaleString())}: ${escapeHTML(update.status)} ${escapeHTML(update.note)}</li>`).join("")}</ul></details></td><td>${formatPrice(order.total)}</td><td><span class="order-status">${escapeHTML(order.status)}</span></td><td>${escapeHTML(order.paymentStatus)}</td><td>${escapeHTML(order.tracking || "—")}</td><td>${["pending", "confirmed"].includes(order.status) ? `<button type="button" class="admin-action-button" data-customer-cancel="${escapeHTML(order.id)}">Cancel</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
}

function renderAll() {
  renderProductList();
  renderCart();
  renderCartPage();
  renderWishlistPage();
  renderCheckout();
  renderDashboardOrders();
  renderProfile();
  renderAdminPage();
  syncWishlistButtons();
}

async function ensureAdminAccess() {
  try {
    const result = await apiRequest("/api/admin/me");
    adminUser = result.user;
    await loadAdminData();
  } catch (error) {
    document.querySelector("#admin").hidden = true;
    if (window.location.hash !== "#admin-login") navigateTo("admin-login");
    showToast(`Admin access required: ${error.message}`);
  }
}

async function ensureCustomerAccess() {
  try {
    const result = await apiRequest("/api/me");
    if (result.user.role !== "customer") throw new Error("Customer sign-in is required for this page.");
    currentUser = result.user;
    profile = { name: result.user.name, email: result.user.email, phone: result.user.phone };
    orders = (await apiRequest("/api/orders")).orders;
    renderProfile();
    renderDashboardOrders();
  } catch (error) {
    document.querySelector("#dashboard").hidden = true;
    if (window.location.hash !== "#home") navigateTo("home");
    showToast(error.message);
    openAccountDialog("signin");
  }
}

function renderRoute() {
  const rawRoute = decodeURIComponent(window.location.hash.slice(1) || "home");
  const [route, productId] = rawRoute.split("/");
  const routes = {
    cart: "cart",
    wishlist: "wishlist",
    checkout: "checkout-page",
    dashboard: "dashboard",
    "admin-login": "admin-login",
    admin: "admin",
    "order-success": "order-success-page"
  };
  const isProductRoute = route === "product" && productId;
  const isAppRoute = isProductRoute || Object.prototype.hasOwnProperty.call(routes, route);
  document.querySelector("#storefront-view").hidden = isAppRoute;
  document.querySelectorAll(".app-page").forEach(page => { page.hidden = true; });

  if (isProductRoute) {
    const page = document.querySelector("#product-page");
    page.hidden = false;
    renderDetailPage(productId);
  } else if (routes[route]) {
    document.querySelector(`#${routes[route]}`).hidden = false;
    if (route === "cart") renderCartPage();
    if (route === "wishlist") renderWishlistPage();
    if (route === "checkout") renderCheckout();
    if (route === "dashboard") {
      renderDashboardOrders();
      renderProfile();
      ensureCustomerAccess();
    }
    if (route === "admin") {
      document.querySelector("#admin").hidden = false;
      ensureAdminAccess();
    }
  } else {
    document.querySelector("#storefront-view").hidden = false;
    const section = document.getElementById(route);
    if (section) requestAnimationFrame(() => section.scrollIntoView({ behavior: "smooth" }));
  }

  if (isAppRoute) window.scrollTo({ top: 0, behavior: "smooth" });
}

function navigateTo(route, productId) {
  const target = productId ? `#product/${encodeURIComponent(productId)}` : `#${route}`;
  if (window.location.hash === target) renderRoute();
  else window.location.hash = target;
}

function openAccountDialog(view = "signin") {
  lastFocusedElement = document.activeElement;
  setAccountView(view);
  dialog.removeAttribute("inert");
  dialog.classList.add("open");
  dialog.setAttribute("aria-hidden", "false");
  syncOverlayState();
  const firstInput = dialog.querySelector(`[data-account-panel="${view}"] input`);
  if (firstInput) firstInput.focus();
  else dialog.querySelector(`[data-account-view="${view}"]`).focus();
}

function closeAccountDialog() {
  dialog.classList.remove("open");
  dialog.setAttribute("aria-hidden", "true");
  dialog.setAttribute("inert", "");
  syncOverlayState();
  if (lastFocusedElement) lastFocusedElement.focus();
}

function setAccountView(view) {
  dialog.querySelectorAll(".account-tab").forEach(tab => {
    const active = tab.dataset.accountView === view;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  dialog.querySelectorAll("[data-account-panel]").forEach(panel => {
    panel.hidden = panel.dataset.accountPanel !== view;
  });
  document.querySelector("#account-title").textContent = view === "register"
    ? "Create your ShopEasy account"
    : view === "profile" ? "Your ShopEasy profile"
      : view === "orders" ? "Your orders" : "Welcome to ShopEasy";
  dialog.querySelectorAll(".form-feedback").forEach(feedback => { feedback.textContent = ""; });
}

function openProductDialog(productId) {
  const product = getProduct(productId);
  if (!product) return;
  selectedProductId = productId;
  lastFocusedElement = document.activeElement;
  productDialog.querySelector(".product-dialog-image").src = product.image;
  productDialog.querySelector(".product-dialog-image").alt = product.imageAlt || product.name;
  productDialog.querySelector(".product-dialog-category").textContent = categoryLabel(product.category).toUpperCase();
  productDialog.querySelector("#product-dialog-title").textContent = product.name;
  productDialog.querySelector(".product-dialog-description").textContent = product.description;
  const discount = Number(product.compareAt) > Number(product.price)
    ? Math.round((1 - Number(product.price) / Number(product.compareAt)) * 100) : 0;
  productDialog.querySelector(".product-dialog-price").innerHTML = `${formatPrice(product.price)}${discount ? ` <del>${formatPrice(product.compareAt)}</del> <span class="discount-percent">${discount}% off</span>` : ""}`;
  productDialog.querySelector(".product-dialog-add").dataset.productId = product.id;
  productDialog.removeAttribute("inert");
  productDialog.classList.add("open");
  productDialog.setAttribute("aria-hidden", "false");
  syncOverlayState();
  productDialog.querySelector(".product-dialog-close").focus();
}

function closeProductDialog() {
  productDialog.classList.remove("open");
  productDialog.setAttribute("aria-hidden", "true");
  productDialog.setAttribute("inert", "");
  syncOverlayState();
  if (lastFocusedElement) lastFocusedElement.focus();
}

function addToCart(productId, quantity = 1) {
  const product = getProduct(productId);
  if (!product) {
    showToast("That product is no longer available.");
    return false;
  }
  const existing = cart.get(productId);
  if (Number.isFinite(Number(product.stock)) && (existing ? existing.quantity : 0) + quantity > Number(product.stock)) {
    showToast(Number(product.stock) < 1 ? "This product is out of stock." : `Only ${product.stock} in stock.`);
    return false;
  }
  cart.set(productId, { ...product, quantity: (existing ? existing.quantity : 0) + quantity });
  saveCart();
  renderCart();
  renderCartPage();
  renderCheckout();
  showToast(`${product.name} added to your cart.`);
  return true;
}

function toggleWishlist(productId) {
  const product = getProduct(productId);
  if (!product) return;
  if (wishlist.has(productId)) wishlist.delete(productId);
  else wishlist.add(productId);
  saveWishlist();
  syncWishlistButtons();
  renderWishlistPage();
  if (drawer.classList.contains("open") && drawerMode === "wishlist") renderWishlistDrawer();
  updateCounts();
  showToast(wishlist.has(productId) ? `${product.name} saved to your wishlist.` : `${product.name} removed from your wishlist.`);
}

function setCategory(category) {
  activeCategory = category;
  renderProductList();
}

function setCollection(collection) {
  activeCollection = collection;
  renderProductList();
}

function clearFilters() {
  searchInput.value = "";
  document.querySelector("#min-price").value = "";
  document.querySelector("#max-price").value = "";
  document.querySelector("#minimum-rating").value = "0";
  document.querySelector("#sort-products").value = "featured";
  activeCategory = "all";
  activeCollection = "all";
  renderProductList();
}

function setDashboardView(view) {
  document.querySelectorAll(".dashboard-tab").forEach(tab => {
    const active = tab.dataset.dashboardView === view;
    tab.classList.toggle("active", active);
    tab.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll(".dashboard-panel").forEach(panel => {
    panel.hidden = panel.dataset.dashboardPanel !== view;
  });
}

function openCheckout() {
  if (!cart.size) {
    showToast("Add a product to your cart before checkout.");
    return;
  }
  navigateTo("checkout");
}

function placeDemoOrder(form, button) {
  if (!cart.size) {
    form.querySelector(".checkout-feedback").textContent = "Your cart is empty. Add an available product before placing an order.";
    return;
  }
  const formData = new FormData(form);
  const customer = Object.fromEntries(formData.entries());
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
  button.textContent = "Placing order…";
  apiRequest("/api/orders", {
    method: "POST",
    body: {
      customer: {
        name: customer.name, email: customer.email, phone: customer.phone,
        address: customer.address, city: customer.city, postalCode: customer.postalCode
      },
      paymentMethod: customer.paymentMethod,
      items: [...cart.values()].map(item => ({ id: item.id, quantity: item.quantity }))
    }
  }).then(async result => {
    cart.clear();
    saveCart();
    document.querySelector(".order-confirmation-copy").textContent = `Order ${result.order.id} was placed. Current status: ${result.order.status}; payment: ${result.order.paymentStatus}.`;
    form.reset();
    if (currentUser && currentUser.role === "customer") orders = [result.order, ...orders];
    await loadStorefrontFromServer();
    renderAll();
    navigateTo("order-success");
    showToast("Order placed. Payment has not been collected or verified.");
  }).catch(error => {
    form.querySelector(".checkout-feedback").textContent = error.message;
    showToast(`Order could not be placed: ${error.message}`);
  }).finally(() => {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    button.textContent = "Place order";
  });
}

function productFromAdminForm(form) {
  const data = new FormData(form);
  const productId = String(data.get("productId") || "");
  const name = String(data.get("name") || "").trim();
  const category = String(data.get("category") || "");
  const price = Number(data.get("price"));
  const compareAt = Number(data.get("compareAt") || 0);
  const image = String(data.get("image") || "");
  return {
    productId, name, category, price, compareAt, image,
    stock: Number(data.get("stock")), description: String(data.get("description") || ""),
    featured: data.get("featured") === "on"
  };
}

function resetAdminForm() {
  const form = document.querySelector("#admin-product-form");
  form.reset();
  form.elements.productId.value = "";
  form.elements.image.value = "assets/images/watch.jpg";
  form.elements.existingImage.value = "assets/images/watch.jpg";
  document.querySelector(".product-image-current").textContent = "Or upload JPEG, PNG, or WebP (max 3 MB).";
  document.querySelector(".admin-cancel-edit").hidden = true;
  form.querySelector('button[type="submit"]').textContent = "Save product";
}

function renderSalesChart() {
  const target = document.querySelector("#sales-chart");
  if (!orders.length) {
    target.innerHTML = `<p class="sales-chart-empty">No local demo sales to chart.</p>`;
    return;
  }
  const now = new Date();
  const days = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(now);
    date.setDate(now.getDate() - (6 - index));
    return { date, cents: 0 };
  });
  orders.forEach(order => {
    const created = new Date(order.createdAt);
    const day = days.find(item => item.date.toDateString() === created.toDateString());
    if (day) day.cents += moneyInCents(order.total);
  });
  const highest = Math.max(1, ...days.map(day => day.cents));
  target.innerHTML = days.map(day => `<div class="sales-bar-group"><div class="sales-bar" style="height:${Math.max(3, day.cents / highest * 95)}px" title="${formatPrice(fromCents(day.cents))}"></div><span>${day.date.toLocaleDateString(undefined, { weekday: "short" })}</span></div>`).join("");
}

function renderAdminPage() {
  document.querySelector("#admin-product-count").textContent = products.length;
  document.querySelector("#admin-order-count").textContent = orders.length;
  document.querySelector("#admin-revenue").textContent = formatPrice(fromCents(orders.reduce((sum, order) => sum + moneyInCents(order.total), 0)));
  const recentOrders = orders.slice(0, 5);
  document.querySelector("#admin-recent-orders").innerHTML = recentOrders.length
    ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Order</th><th>Customer</th><th>Total</th><th>Mode</th></tr></thead><tbody>${recentOrders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(order.customer.name)}</td><td>${formatPrice(order.total)}</td><td>Local demo</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty-state"><b>No local demo orders</b><p>Real order data is not connected.</p></div>`;
  document.querySelector("#admin-product-list").innerHTML = `<div class="table-scroll"><table class="admin-product-table"><thead><tr><th>Image</th><th>Product</th><th>Category</th><th>Price</th><th>Local actions</th></tr></thead><tbody>${products.map(product => `<tr data-admin-product="${escapeHTML(product.id)}"><td><img src="${escapeHTML(product.image)}" alt=""></td><td>${escapeHTML(product.name)}</td><td>${escapeHTML(categoryLabel(product.category))}</td><td>${formatPrice(product.price)}</td><td><div class="admin-row-actions"><button type="button" data-edit-product="${escapeHTML(product.id)}">Edit</button><button class="delete-product-button" type="button" data-delete-product="${escapeHTML(product.id)}">Delete</button></div></td></tr>`).join("")}</tbody></table></div>`;
  renderSalesChart();
}

function renderDashboardOrders() {
  const target = document.querySelector("#dashboard-orders");
  if (!orders.length) {
    target.innerHTML = `<div class="empty-state"><b>No local demo orders</b><p>Orders created through the preview checkout will appear here. This is not a connected order history.</p></div>`;
    return;
  }
  target.innerHTML = `<div class="table-scroll"><table class="dashboard-orders-table"><thead><tr><th>Order</th><th>Date</th><th>Items</th><th>Preview total</th><th>Status</th></tr></thead><tbody>${orders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(new Date(order.createdAt).toLocaleDateString())}</td><td>${order.items.reduce((sum, item) => sum + item.quantity, 0)}</td><td>${formatPrice(order.total)}</td><td><span class="order-status">Local demo</span></td></tr>`).join("")}</tbody></table></div>`;
}

function renderProfile() {
  const form = document.querySelector("#profile-form");
  ["name", "email", "phone"].forEach(name => { form.elements[name].value = profile[name] || ""; });
}

function renderCartPage() {
  const lines = [...cart.values()];
  const subtotal = subtotalCents();
  const shipping = shippingCents(subtotal);
  document.querySelector("#cart-page-items").innerHTML = lines.length ? lines.map(item => `
    <article class="cart-page-item" data-cart-page-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="">
      <div><h3>${escapeHTML(item.name)}</h3><p>${formatPrice(item.price)} each</p><div class="quantity-control"><button type="button" data-page-quantity="-1" aria-label="Decrease ${escapeHTML(item.name)} quantity">−</button><span>${item.quantity}</span><button type="button" data-page-quantity="1" aria-label="Increase ${escapeHTML(item.name)} quantity">+</button></div></div>
      <div class="cart-page-line-total">${formatPrice(item.price * item.quantity)}</div>
      <div class="cart-page-item-actions"><span>Quantity: ${item.quantity}</span><button class="remove-item cart-page-remove" type="button" aria-label="Remove ${escapeHTML(item.name)}">Remove item</button></div>
    </article>`).join("") : `<div class="empty-state"><b>Your cart is empty</b><p>Browse the preview catalog and add a find you like.</p><button class="button button-primary" type="button" data-navigate="home">Browse products</button></div>`;
  document.querySelector("#cart-page-subtotal").textContent = formatPrice(fromCents(subtotal));
  document.querySelector("#cart-page-shipping").textContent = "Not configured";
  document.querySelector("#cart-page-total").textContent = formatPrice(fromCents(subtotal + shipping));
  document.querySelector(".cart-checkout-button").disabled = cart.size === 0;
}

function renderWishlistPage() {
  const saved = products.filter(product => wishlist.has(product.id));
  document.querySelector("#wishlist-page-items").innerHTML = saved.length ? saved.map(item => `
    <article class="wishlist-page-card" data-wishlist-page-id="${escapeHTML(item.id)}">
      <img src="${escapeHTML(item.image)}" alt="${escapeHTML(item.imageAlt || item.name)}" loading="lazy">
      <div><h2>${escapeHTML(item.name)}</h2><p>${formatPrice(item.price)}</p><button class="button button-primary wishlist-page-add" type="button" data-wishlist-add="${escapeHTML(item.id)}">Add to cart</button><button class="button button-secondary wishlist-page-remove" type="button" data-wishlist-remove="${escapeHTML(item.id)}">Remove</button></div>
    </article>`).join("") : `<div class="empty-state"><b>No saved products yet</b><p>Use a product heart to keep your favorite preview items here.</p><button class="button button-primary" type="button" data-navigate="home">Explore products</button></div>`;
}

function renderCheckout() {
  const subtotal = subtotalCents();
  const shipping = shippingCents(subtotal);
  document.querySelector("#checkout-items").innerHTML = cart.size
    ? [...cart.values()].map(item => `<div class="checkout-item"><span>${escapeHTML(item.name)} × ${item.quantity}</span><strong>${formatPrice(item.price * item.quantity)}</strong></div>`).join("")
    : `<div class="empty-state"><b>Your cart is empty</b><p>Add items before opening checkout.</p><button class="button button-secondary" type="button" data-navigate="home">Return to shop</button></div>`;
  document.querySelector("#checkout-subtotal").textContent = formatPrice(fromCents(subtotal));
  document.querySelector("#checkout-shipping").textContent = "Not configured";
  document.querySelector("#checkout-total").textContent = formatPrice(fromCents(subtotal + shipping));
  document.querySelector(".place-order-button").disabled = cart.size === 0;
  document.querySelector(".checkout-feedback").textContent = cart.size ? "" : "Add a product to your cart before placing a demo order.";
}

function renderAll() {
  renderProductList();
  renderCart();
  renderCartPage();
  renderWishlistPage();
  renderCheckout();
  renderDashboardOrders();
  renderProfile();
  renderAdminPage();
  syncWishlistButtons();
}

searchInput.addEventListener("input", renderProductList);
document.querySelector(".search-form").addEventListener("submit", event => {
  event.preventDefault();
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
});
document.querySelector("#min-price").addEventListener("input", renderProductList);
document.querySelector("#max-price").addEventListener("input", renderProductList);
document.querySelector("#minimum-rating").addEventListener("change", renderProductList);
document.querySelector("#sort-products").addEventListener("change", renderProductList);
categoryTabs.forEach(tab => tab.addEventListener("click", () => setCategory(tab.dataset.category)));
collectionTabs.forEach(tab => tab.addEventListener("click", () => setCollection(tab.dataset.collection)));
document.querySelectorAll(".category-card").forEach(card => card.addEventListener("click", () => {
  setCategory(card.dataset.category);
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
}));
document.querySelector(".promo-button").addEventListener("click", () => {
  setCollection("deals");
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
});
document.querySelector(".flash-sale-button").addEventListener("click", () => {
  setCollection("deals");
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
});
document.querySelectorAll("[data-collection-link]").forEach(link => link.addEventListener("click", event => {
  event.preventDefault();
  setCollection(link.dataset.collectionLink);
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
}));
document.querySelector(".view-all").addEventListener("click", event => {
  event.preventDefault();
  clearFilters();
  document.querySelector("#products").scrollIntoView({ behavior: "smooth" });
});
document.querySelector(".clear-filters").addEventListener("click", clearFilters);

productGrid.addEventListener("click", event => {
  const card = event.target.closest(".product-card");
  if (!card) return;
  const productId = card.dataset.productId;
  if (event.target.closest(".add-cart-button")) {
    const button = event.target.closest(".add-cart-button");
    if (addToCart(productId)) {
      button.classList.add("added");
      button.querySelector("span").textContent = "Added!";
      window.setTimeout(() => {
        if (button.isConnected) {
          button.classList.remove("added");
          button.querySelector("span").textContent = "Add to cart";
        }
      }, 900);
    }
  } else if (event.target.closest(".wishlist-button")) {
    toggleWishlist(productId);
  } else if (event.target.closest(".product-details-button")) {
    navigateTo("product", productId);
  }
});

document.querySelector("#detail-thumbnails").addEventListener("click", event => {
  const thumbnail = event.target.closest(".detail-thumbnail");
  if (thumbnail) document.querySelector("#detail-main-image").src = thumbnail.querySelector("img").src;
});
document.querySelectorAll("[data-detail-quantity]").forEach(button => button.addEventListener("click", () => {
  selectedDetailQuantity = Math.max(1, selectedDetailQuantity + Number(button.dataset.detailQuantity));
  document.querySelector("#detail-quantity").textContent = selectedDetailQuantity;
}));
document.querySelector(".detail-add-button").addEventListener("click", () => addToCart(selectedProductId, selectedDetailQuantity));
document.querySelector(".detail-buy-button").addEventListener("click", () => {
  if (addToCart(selectedProductId, selectedDetailQuantity)) openCheckout();
});
document.querySelector(".detail-wishlist-button").addEventListener("click", () => {
  if (selectedProductId) toggleWishlist(selectedProductId);
});
document.querySelector("#related-product-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-open-product]");
  if (button) navigateTo("product", button.dataset.openProduct);
});

drawerBody.addEventListener("click", event => {
  const cartLine = event.target.closest("[data-cart-id]");
  const savedLine = event.target.closest("[data-wishlist-id]");
  const quantityButton = event.target.closest("[data-quantity]");
  if (quantityButton && cartLine) {
    const id = cartLine.dataset.cartId;
    const item = cart.get(id);
    item.quantity += Number(quantityButton.dataset.quantity);
    if (item.quantity <= 0) cart.delete(id);
    saveCart();
    renderCart();
    renderCartPage();
    renderCheckout();
  } else if (event.target.closest(".remove-item") && cartLine) {
    cart.delete(cartLine.dataset.cartId);
    saveCart();
    renderCart();
    renderCartPage();
    renderCheckout();
    showToast("Item removed from your cart.");
  } else if (event.target.closest(".remove-saved") && savedLine) {
    wishlist.delete(savedLine.dataset.wishlistId);
    saveWishlist();
    syncWishlistButtons();
    renderWishlistDrawer();
    renderWishlistPage();
  } else if (event.target.closest("[data-add-saved]")) {
    addToCart(event.target.closest("[data-add-saved]").dataset.addSaved);
  }
});

document.querySelector("#cart-page-items").addEventListener("click", event => {
  const line = event.target.closest("[data-cart-page-id]");
  if (!line) return;
  const id = line.dataset.cartPageId;
  const quantityButton = event.target.closest("[data-page-quantity]");
  if (quantityButton) {
    const item = cart.get(id);
    item.quantity += Number(quantityButton.dataset.pageQuantity);
    if (item.quantity <= 0) cart.delete(id);
    saveCart();
    renderCart();
    renderCartPage();
    renderCheckout();
  } else if (event.target.closest(".cart-page-remove")) {
    cart.delete(id);
    saveCart();
    renderCart();
    renderCartPage();
    renderCheckout();
    showToast("Item removed from your cart.");
  }
});

document.querySelector("#wishlist-page-items").addEventListener("click", event => {
  const addButton = event.target.closest("[data-wishlist-add]");
  const removeButton = event.target.closest("[data-wishlist-remove]");
  if (addButton) addToCart(addButton.dataset.wishlistAdd);
  if (removeButton) {
    wishlist.delete(removeButton.dataset.wishlistRemove);
    saveWishlist();
    renderWishlistPage();
    syncWishlistButtons();
    updateCounts();
    showToast("Item removed from your wishlist.");
  }
});

document.querySelector(".cart-button").addEventListener("click", () => openDrawer("cart"));
document.querySelector(".header-wishlist").addEventListener("click", () => openDrawer("wishlist"));
document.querySelector(".drawer-close").addEventListener("click", closeDrawer);
drawerBackdrop.addEventListener("click", closeDrawer);
checkoutButton.addEventListener("click", openCheckout);
document.querySelector(".cart-checkout-button").addEventListener("click", openCheckout);
document.querySelector(".drawer-cart-page-button").addEventListener("click", () => {
  closeDrawer();
  navigateTo("cart");
});
document.querySelector(".drawer-wishlist-page-button").addEventListener("click", () => {
  closeDrawer();
  navigateTo("wishlist");
});

document.querySelector(".account-button").addEventListener("click", () => openAccountDialog());
document.querySelector(".dialog-close").addEventListener("click", closeAccountDialog);
dialogBackdrop.addEventListener("click", () => {
  if (dialog.classList.contains("open")) closeAccountDialog();
  if (productDialog.classList.contains("open")) closeProductDialog();
});
document.querySelector(".product-dialog-close").addEventListener("click", closeProductDialog);
document.querySelector(".product-dialog-add").addEventListener("click", event => {
  if (addToCart(event.currentTarget.dataset.productId)) closeProductDialog();
});
document.querySelector(".product-dialog-full-details").addEventListener("click", () => {
  closeProductDialog();
  navigateTo("product", selectedProductId);
});
document.querySelectorAll(".account-tab").forEach(tab => tab.addEventListener("click", () => setAccountView(tab.dataset.accountView)));
document.querySelector(".account-nav-link").addEventListener("click", event => {
  event.preventDefault();
  document.querySelector(".primary-nav").classList.remove("open");
  const menuToggle = document.querySelector(".menu-toggle");
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open navigation menu");
  menuToggle.querySelector("use").setAttribute("href", "assets/icons/icons.svg#menu");
  openAccountDialog();
});
document.querySelectorAll('.account-form[data-account-panel="signin"], .account-form[data-account-panel="register"]').forEach(form => form.addEventListener("submit", async event => {
  event.preventDefault();
  const feedback = form.querySelector(".form-feedback");
  const data = new FormData(form);
  const register = form.dataset.accountPanel === "register";
  try {
    const result = await apiRequest(register ? "/api/auth/register" : "/api/auth/login", {
      method: "POST",
      body: {
        name: data.get("name"),
        email: data.get("email"),
        password: data.get("password")
      }
    });
    currentUser = result.user;
    profile = { name: result.user.name, email: result.user.email, phone: result.user.phone || "" };
    closeAccountDialog();
    showToast(register ? "Your ShopEasy account is ready." : "Signed in to ShopEasy.");
    if (window.location.hash === "#dashboard") ensureCustomerAccess();
  } catch (error) {
    feedback.textContent = error.message;
  }
}));

document.querySelector("#admin-login-form").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const feedback = form.querySelector(".form-feedback");
  try {
    const result = await apiRequest("/api/admin/login", {
      method: "POST",
      body: { email: data.get("email"), password: data.get("password") }
    });
    adminUser = result.user;
    navigateTo("admin");
  } catch (error) {
    feedback.textContent = error.message;
  }
});
document.querySelectorAll("[data-toggle-password]").forEach(button => button.addEventListener("click", () => {
  const input = document.getElementById(button.dataset.togglePassword);
  const reveal = input.type === "password";
  input.type = reveal ? "text" : "password";
  button.textContent = reveal ? "Hide" : "Show";
  button.setAttribute("aria-pressed", String(reveal));
}));
document.querySelector(".forgot-password").addEventListener("click", () => {
  dialog.querySelector('[data-account-panel="signin"] .form-feedback').textContent =
    "Password reset email is not configured. Contact the store administrator.";
});

document.querySelector("#checkout-form").addEventListener("submit", event => {
  event.preventDefault();
  placeDemoOrder(event.currentTarget, event.currentTarget.querySelector(".place-order-button"));
});
document.querySelector("#profile-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  const updated = { name: form.elements.name.value.trim(), phone: form.elements.phone.value.trim() };
  apiRequest("/api/me", { method: "PATCH", body: updated }).then(() => {
    profile = { ...profile, ...updated };
    currentUser = { ...currentUser, ...updated };
    form.querySelector(".profile-feedback").textContent = "Profile updated.";
    showToast("Your account profile was updated.");
  }).catch(error => {
    form.querySelector(".profile-feedback").textContent = error.message;
  });
});
document.querySelectorAll(".dashboard-tab").forEach(tab => tab.addEventListener("click", () => setDashboardView(tab.dataset.dashboardView)));
document.querySelector("[data-customer-logout]").addEventListener("click", async () => {
  try {
    await apiRequest("/api/auth/logout", { method: "POST", body: {} });
    currentUser = null;
    orders = [];
    profile = {};
    navigateTo("home");
    showToast("You have signed out.");
  } catch (error) {
    showToast(`Could not sign out: ${error.message}`);
  }
});

document.querySelector("#admin-product-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  (async () => {
    const entry = productFromAdminForm(form);
    if (!entry.name || !categoryNames[entry.category] || !Number.isFinite(entry.price) || entry.price <= 0
      || !Number.isFinite(entry.compareAt) || entry.compareAt < 0 || !Number.isInteger(entry.stock) || entry.stock < 0) {
      throw new Error("Enter a valid product name, category, price, compare-at price, and stock quantity.");
    }
    let image = entry.image || form.elements.existingImage.value;
    const file = form.elements.imageFile.files[0];
    if (file) {
      if (file.size > 3_000_000) throw new Error("Product images must be at most 3 MB.");
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error("The selected image could not be read."));
        reader.readAsDataURL(file);
      });
      image = (await apiRequest("/api/admin/images", { method: "POST", body: { dataUrl } })).image;
    }
    const payload = {
      name: entry.name, category: entry.category, price: entry.price, compareAt: entry.compareAt,
      stock: entry.stock, image, description: entry.description, featured: entry.featured
    };
    await apiRequest(entry.productId ? `/api/admin/products/${encodeURIComponent(entry.productId)}` : "/api/admin/products", {
      method: entry.productId ? "PATCH" : "POST", body: payload
    });
    resetAdminForm();
    await loadAdminData();
    await loadStorefrontFromServer();
    showToast(entry.productId ? "Product updated." : "Product added.");
  })().catch(error => showToast(`Product could not be saved: ${error.message}`)).finally(() => {
    button.disabled = false;
    button.removeAttribute("aria-busy");
  });
  button.disabled = true;
  button.setAttribute("aria-busy", "true");
});
document.querySelector(".admin-cancel-edit").addEventListener("click", resetAdminForm);
document.querySelector("#admin-product-list").addEventListener("click", event => {
  const editButton = event.target.closest("[data-edit-product]");
  const deleteButton = event.target.closest("[data-delete-product]");
  if (editButton) {
    const product = adminProducts.find(item => item.id === editButton.dataset.editProduct);
    if (!product) return;
    const form = document.querySelector("#admin-product-form");
    form.elements.productId.value = product.id;
    form.elements.name.value = product.name;
    form.elements.category.value = product.category;
    form.elements.price.value = product.price;
    form.elements.compareAt.value = product.compareAt;
    form.elements.image.value = product.image;
    form.elements.existingImage.value = bundledImages.includes(product.image) ? product.image : "assets/images/watch.jpg";
    form.elements.stock.value = product.stock;
    form.elements.featured.checked = product.featured;
    form.elements.description.value = product.description || "";
    document.querySelector(".product-image-current").textContent = `Current image: ${product.image}`;
    form.querySelector('button[type="submit"]').textContent = "Save changes";
    document.querySelector(".admin-cancel-edit").hidden = false;
    form.scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (deleteButton) {
    const id = deleteButton.dataset.deleteProduct;
    const product = adminProducts.find(item => item.id === id);
    if (!product || !window.confirm(`Archive "${product.name}" from the storefront?`)) return;
    apiRequest(`/api/admin/products/${encodeURIComponent(id)}`, { method: "DELETE" })
      .then(async () => { await loadAdminData(); await loadStorefrontFromServer(); showToast("Product archived."); })
      .catch(error => showToast(`Product could not be archived: ${error.message}`));
  }
});

document.querySelector("#admin-category-form").addEventListener("submit", event => {
  event.preventDefault();
  const form = event.currentTarget;
  apiRequest("/api/admin/categories", { method: "POST", body: { name: form.elements.name.value.trim() } })
    .then(async result => {
      categoryNames[result.category.slug] = result.category.name;
      form.reset();
      await loadAdminData();
      await loadStorefrontFromServer();
      showToast("Category created.");
    }).catch(error => showToast(`Category could not be created: ${error.message}`));
});

document.querySelector("#admin-categories").addEventListener("click", event => {
  const button = event.target.closest("[data-delete-category]");
  if (!button) return;
  apiRequest(`/api/admin/categories/${encodeURIComponent(button.dataset.deleteCategory)}`, { method: "DELETE" })
    .then(async () => { await loadAdminData(); await loadStorefrontFromServer(); showToast("Category deleted."); })
    .catch(error => showToast(`Category could not be deleted: ${error.message}`));
});

document.querySelector("#admin-inventory").addEventListener("click", event => {
  const button = event.target.closest("[data-inventory-edit]");
  if (!button) return;
  const product = adminProducts.find(item => item.id === button.dataset.inventoryEdit);
  if (product) {
    document.querySelector('[data-admin-view="products"]').click();
    [...document.querySelectorAll("#admin-product-list [data-edit-product]")]
      .find(editButton => editButton.dataset.editProduct === product.id)?.click();
    document.querySelector("#admin-product-form").elements.stock.focus();
  }
});

document.querySelectorAll("[data-admin-view]").forEach(button => button.addEventListener("click", () => {
  const view = button.dataset.adminView;
  document.querySelectorAll(".admin-view").forEach(panel => { panel.hidden = panel.dataset.adminPanel !== view; });
  document.querySelectorAll("[data-admin-view]").forEach(item => item.classList.toggle("active", item === button));
  const titles = {
    overview: "Dashboard overview", analytics: "Website & sales analytics", customers: "Customer management",
    orders: "Order management", payments: "Payment records", products: "Product management",
    categories: "Product categories", inventory: "Inventory", notifications: "Notifications", settings: "Settings"
  };
  document.querySelector("#admin-title").textContent = titles[view] || "ShopEasy Admin";
}));

document.querySelectorAll("[data-admin-jump]").forEach(button => button.addEventListener("click", () => {
  document.querySelector(`[data-admin-view="${button.dataset.adminJump}"]`).click();
}));

document.querySelector("#customer-search").addEventListener("input", () => {
  loadAdminCustomers().catch(error => showToast(`Customer search failed: ${error.message}`));
});
document.querySelector("#customer-filter").addEventListener("change", () => {
  loadAdminCustomers().catch(error => showToast(`Customer filter failed: ${error.message}`));
});
document.querySelector("#admin-customers").addEventListener("click", async event => {
  const detailButton = event.target.closest("[data-customer-detail]");
  const toggleButton = event.target.closest("[data-customer-toggle]");
  if (detailButton) {
    try {
      const result = await apiRequest(`/api/admin/customers/${detailButton.dataset.customerDetail}`);
      const customer = result.customer;
      document.querySelector("#customer-detail-content").innerHTML = `
        <dl class="customer-detail-list"><dt>Customer ID</dt><dd>${customer.id}</dd><dt>Name</dt><dd>${escapeHTML(customer.name)}</dd>
        <dt>Email</dt><dd>${escapeHTML(customer.email)}</dd><dt>Phone</dt><dd>${escapeHTML(customer.phone || "—")}</dd>
        <dt>Registered</dt><dd>${escapeHTML(new Date(customer.created_at).toLocaleString())}</dd><dt>Status</dt><dd>${customer.active ? "Active" : "Inactive"}</dd></dl>
        <h3>Order history</h3>${result.orders.length ? `<div class="table-scroll"><table class="admin-orders-table"><thead><tr><th>Order</th><th>Date</th><th>Total</th><th>Status</th></tr></thead><tbody>${result.orders.map(order => `<tr><td>${escapeHTML(order.id)}</td><td>${escapeHTML(new Date(order.createdAt).toLocaleDateString())}</td><td>${formatPrice(order.total)}</td><td>${escapeHTML(order.status)}</td></tr>`).join("")}</tbody></table></div>` : "<p>No orders yet.</p>"}`;
      document.querySelector("#customer-detail-dialog").showModal();
    } catch (error) {
      showToast(`Customer details could not be loaded: ${error.message}`);
    }
  } else if (toggleButton) {
    try {
      await apiRequest(`/api/admin/customers/${toggleButton.dataset.customerToggle}`, {
        method: "PATCH", body: { active: toggleButton.dataset.active !== "true" }
      });
      await loadAdminCustomers();
      showToast("Customer account status updated.");
    } catch (error) {
      showToast(`Customer account could not be updated: ${error.message}`);
    }
  }
});
document.querySelector("[data-customer-detail-close]").addEventListener("click", () => {
  document.querySelector("#customer-detail-dialog").close();
});
document.querySelector("#order-search").addEventListener("input", () => {
  loadAdminOrders().catch(error => showToast(`Order search failed: ${error.message}`));
});
document.querySelector("#order-filter").addEventListener("change", () => {
  loadAdminOrders().catch(error => showToast(`Order filter failed: ${error.message}`));
});
document.querySelector("#admin-orders").addEventListener("click", async event => {
  const button = event.target.closest("[data-order-save]");
  if (!button) return;
  const row = button.closest("[data-admin-order]");
  try {
    await apiRequest(`/api/admin/orders/${encodeURIComponent(row.dataset.adminOrder)}`, {
      method: "PATCH",
      body: {
        status: row.querySelector("[data-order-status]").value,
        tracking: row.querySelector("[data-order-tracking]").value.trim()
      }
    });
    await loadAdminData();
    showToast("Order status and tracking updated.");
  } catch (error) {
    showToast(`Order could not be updated: ${error.message}`);
  }
});
document.querySelector("#admin-notifications").addEventListener("click", async event => {
  const button = event.target.closest("[data-notification-read]");
  if (!button) return;
  try {
    await apiRequest(`/api/admin/notifications/${button.dataset.notificationRead}`, { method: "PATCH" });
    await loadAdminData();
  } catch (error) {
    showToast(`Notification could not be updated: ${error.message}`);
  }
});
document.querySelector("#dashboard-orders").addEventListener("click", async event => {
  const button = event.target.closest("[data-customer-cancel]");
  if (!button || !window.confirm(`Cancel order ${button.dataset.customerCancel}?`)) return;
  try {
    await apiRequest(`/api/orders/${encodeURIComponent(button.dataset.customerCancel)}/cancel`, { method: "POST", body: {} });
    orders = (await apiRequest("/api/orders")).orders;
    renderDashboardOrders();
    showToast("Order cancelled.");
  } catch (error) {
    showToast(`Order could not be cancelled: ${error.message}`);
  }
});
document.querySelectorAll("[data-admin-logout]").forEach(button => button.addEventListener("click", async () => {
  try {
    await apiRequest("/api/admin/logout", { method: "POST", body: {} });
    adminUser = null;
    adminSummary = null;
    navigateTo("admin-login");
    showToast("Administrator signed out.");
  } catch (error) {
    showToast(`Could not sign out: ${error.message}`);
  }
}));

document.querySelector(".newsletter-form").addEventListener("submit", event => {
  event.preventDefault();
  event.currentTarget.querySelector(".newsletter-feedback").textContent =
    "Thanks for your interest. Connect an email service to receive newsletter subscriptions.";
});

document.addEventListener("click", event => {
  const nav = event.target.closest("[data-navigate]");
  if (!nav) return;
  event.preventDefault();
  if (drawer.classList.contains("open")) closeDrawer();
  if (dialog.classList.contains("open")) closeAccountDialog();
  navigateTo(nav.dataset.navigate);
});
document.querySelectorAll(".primary-nav a:not(.account-nav-link)").forEach(link => link.addEventListener("click", () => {
  const menuToggle = document.querySelector(".menu-toggle");
  menuToggle.setAttribute("aria-expanded", "false");
  menuToggle.setAttribute("aria-label", "Open navigation menu");
  menuToggle.querySelector("use").setAttribute("href", "assets/icons/icons.svg#menu");
  document.querySelector(".primary-nav").classList.remove("open");
}));

const menuToggle = document.querySelector(".menu-toggle");
menuToggle.addEventListener("click", () => {
  const open = menuToggle.getAttribute("aria-expanded") !== "true";
  menuToggle.setAttribute("aria-expanded", String(open));
  menuToggle.setAttribute("aria-label", open ? "Close navigation menu" : "Open navigation menu");
  document.querySelector(".primary-nav").classList.toggle("open", open);
  menuToggle.querySelector("use").setAttribute("href", open ? "assets/icons/icons.svg#close" : "assets/icons/icons.svg#menu");
});
document.addEventListener("keydown", event => {
  if (event.key === "/" && !["INPUT", "TEXTAREA"].includes(document.activeElement.tagName)) {
    event.preventDefault();
    searchInput.focus();
  }
  if (event.key === "Escape") {
    if (drawer.classList.contains("open")) closeDrawer();
    if (dialog.classList.contains("open")) closeAccountDialog();
    if (productDialog.classList.contains("open")) closeProductDialog();
    menuToggle.setAttribute("aria-expanded", "false");
    menuToggle.setAttribute("aria-label", "Open navigation menu");
    menuToggle.querySelector("use").setAttribute("href", "assets/icons/icons.svg#menu");
    document.querySelector(".primary-nav").classList.remove("open");
  }
});
window.addEventListener("hashchange", () => {
  renderRoute();
  trackVisitorPage();
});
window.addEventListener("scroll", () => {
  document.querySelector(".back-to-top").classList.toggle("visible", window.scrollY > 420);
}, { passive: true });
document.querySelector(".back-to-top").addEventListener("click", () => window.scrollTo({ top: 0, behavior: "smooth" }));
window.addEventListener("storage", event => {
  if (![STORAGE_KEYS.cart, STORAGE_KEYS.wishlist].includes(event.key) && event.key !== null) return;
  cart.clear();
  wishlist.clear();
  const savedCart = readStorage(STORAGE_KEYS.cart, []);
  const savedWishlist = readStorage(STORAGE_KEYS.wishlist, []);
  if (Array.isArray(savedCart)) savedCart.forEach(entry => {
    const product = getProduct(entry && entry.id);
    if (product && Number.isInteger(entry.quantity) && entry.quantity > 0) {
      cart.set(product.id, { ...product, quantity: entry.quantity });
    }
  });
  if (Array.isArray(savedWishlist)) savedWishlist.forEach(id => {
    if (getProduct(id)) wishlist.add(id);
  });
  renderAll();
  renderRoute();
});

let demoCountdownSeconds = 30 * 60;
function updateDemoCountdown() {
  const hours = Math.floor(demoCountdownSeconds / 3600);
  const minutes = Math.floor((demoCountdownSeconds % 3600) / 60);
  const seconds = demoCountdownSeconds % 60;
  document.querySelector("[data-countdown-hours]").textContent = String(hours).padStart(2, "0");
  document.querySelector("[data-countdown-minutes]").textContent = String(minutes).padStart(2, "0");
  document.querySelector("[data-countdown-seconds]").textContent = String(seconds).padStart(2, "0");
  if (demoCountdownSeconds > 0) demoCountdownSeconds -= 1;
}

document.querySelector("#current-year").textContent = new Date().getFullYear();
loadPersistentState();
renderAll();
renderRoute();
loadStorefrontFromServer().then(trackVisitorPage);
updateDemoCountdown();
window.setInterval(updateDemoCountdown, 1000);
