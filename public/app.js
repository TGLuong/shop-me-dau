// ==========================================
// 1. STATE
// ==========================================
let state = {
    settings: { shopName: "", shopDesc: "", zaloPhone: "", promoText: "" },
    products: [],
    cart: [], // [{ productId, qty }] — giỏ hàng lưu riêng trên máy khách
    filters: {
        search: "",
        status: "ALL",
        category: "ALL",
        brand: "ALL",
        sort: "newest"
    },
    isAdmin: false
};

const CART_KEY = 'boutique_mini_cart';

// ==========================================
// 2. API & INITIALIZATION
// ==========================================
async function api(path, options = {}) {
    const opts = { credentials: 'same-origin', ...options };
    if (opts.body && !(opts.body instanceof Blob) && typeof opts.body !== 'string') {
        opts.body = JSON.stringify(opts.body);
        opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    }
    const res = await fetch(path, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { /* empty body */ }
    if (!res.ok) {
        if (res.status === 401 && state.isAdmin && !path.endsWith('/login')) {
            state.isAdmin = false;
            updateAdminModeUI();
        }
        throw new Error((data && data.error) || `Lỗi máy chủ (${res.status})`);
    }
    return data;
}

async function loadState() {
    try {
        const savedCart = localStorage.getItem(CART_KEY);
        if (savedCart) state.cart = JSON.parse(savedCart);
    } catch (e) { /* localStorage không khả dụng */ }

    const data = await api('/api/bootstrap');
    state.settings = data.settings;
    state.products = data.products;
    state.isAdmin = !!data.isAdmin;
}

function saveCartToStorage() {
    try {
        localStorage.setItem(CART_KEY, JSON.stringify(state.cart));
    } catch (e) { /* bỏ qua */ }
}

function upsertProductInState(product) {
    const idx = state.products.findIndex(p => p.id === product.id);
    if (idx === -1) state.products.unshift(product);
    else state.products[idx] = product;
}

function escapeHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

window.onload = async function() {
    lucide.createIcons();
    try {
        await loadState();
    } catch (e) {
        document.getElementById('product-grid').innerHTML =
            `<p class="col-span-full py-16 text-center text-xs text-red-500">Không tải được dữ liệu. Vui lòng tải lại trang.</p>`;
        return;
    }
    applyShopSettingsUI();
    renderBrandFilters();
    updateAdminModeUI(); // render sản phẩm + giỏ hàng
    lucide.createIcons();
};

// ==========================================
// 3. UI RENDERING & FILTERING
// ==========================================
function applyShopSettingsUI() {
    document.title = state.settings.shopName;
    document.getElementById('display-shop-name').textContent = state.settings.shopName;
    document.getElementById('footer-shop-name').textContent = state.settings.shopName;
    document.getElementById('display-shop-desc').textContent = state.settings.shopDesc;
    document.getElementById('promo-text').textContent = state.settings.promoText;
}

function formatVND(amount) {
    return Number(amount).toLocaleString('vi-VN') + 'đ';
}

function getStatusConfig(status) {
    switch (status) {
        case 'IN_STOCK':
            return {
                label: 'Sẵn hàng',
                badgeClass: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
                dotClass: 'bg-emerald-500'
            };
        case 'PRE_ORDER':
            return {
                label: 'Đang về',
                badgeClass: 'bg-amber-50 text-amber-700 border border-amber-200',
                dotClass: 'bg-amber-500'
            };
        case 'SOLD_OUT':
        default:
            return {
                label: 'Hết hàng',
                badgeClass: 'bg-gray-100 text-gray-500 border border-gray-200',
                dotClass: 'bg-gray-400'
            };
    }
}

function getCategoryLabel(cat) {
    const map = {
        'Skincare': 'Skincare',
        'Makeup': 'Makeup',
        'Perfume': 'Nước hoa',
        'CleansingSun': 'Chống nắng & Làm sạch'
    };
    return map[cat] || cat;
}

function renderBrandFilters() {
    const container = document.getElementById('brand-filters');
    // Extract unique brands from current products
    const brands = [...new Set(state.products.map(p => p.brand.trim()).filter(Boolean))].sort();
    
    let html = `
        <button onclick="setFilter('brand', 'ALL')" data-brand="ALL" 
            class="brand-pill px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${state.filters.brand === 'ALL' ? 'bg-boutique-charcoal text-white border-boutique-charcoal' : 'bg-white text-boutique-muted border-boutique-border hover:border-boutique-roseDark'}">
            Tất cả hãng
        </button>
    `;

    brands.forEach(brand => {
        const isActive = state.filters.brand.toLowerCase() === brand.toLowerCase();
        html += `
            <button data-brand="${escapeHtml(brand)}" onclick="setFilter('brand', this.dataset.brand)" 
                class="brand-pill px-2.5 py-1 rounded-full text-[11px] font-medium whitespace-nowrap transition border ${isActive ? 'bg-boutique-charcoal text-white border-boutique-charcoal' : 'bg-white text-boutique-charcoal border-boutique-border hover:border-boutique-roseDark'}">
                ${escapeHtml(brand)}
            </button>
        `;
    });

    container.innerHTML = html;
}

function updateStatusCounts() {
    const total = state.products.length;
    const inStock = state.products.filter(p => p.status === 'IN_STOCK').length;
    const preOrder = state.products.filter(p => p.status === 'PRE_ORDER').length;
    const soldOut = state.products.filter(p => p.status === 'SOLD_OUT').length;

    document.getElementById('count-all').textContent = total;
    document.getElementById('count-instock').textContent = inStock;
    document.getElementById('count-preorder').textContent = preOrder;
    document.getElementById('count-soldout').textContent = soldOut;
}

function renderProducts() {
    updateStatusCounts();
    const grid = document.getElementById('product-grid');
    const emptyState = document.getElementById('empty-state');

    // Filter products
    let filtered = state.products.filter(p => {
        const matchSearch = !state.filters.search || 
            p.name.toLowerCase().includes(state.filters.search) || 
            p.brand.toLowerCase().includes(state.filters.search) ||
            (p.note && p.note.toLowerCase().includes(state.filters.search));
        
        const matchStatus = state.filters.status === 'ALL' || p.status === state.filters.status;
        const matchCategory = state.filters.category === 'ALL' || p.category === state.filters.category;
        const matchBrand = state.filters.brand === 'ALL' || p.brand.toLowerCase() === state.filters.brand.toLowerCase();

        return matchSearch && matchStatus && matchCategory && matchBrand;
    });

    // Sort products
    filtered.sort((a, b) => {
        if (state.filters.sort === 'price-asc') return a.price - b.price;
        if (state.filters.sort === 'price-desc') return b.price - a.price;
        if (state.filters.sort === 'brand') return a.brand.localeCompare(b.brand);
        return (b.updatedAt || 0) - (a.updatedAt || 0);
    });

    document.getElementById('showing-count').textContent = filtered.length;

    if (filtered.length === 0) {
        grid.innerHTML = '';
        emptyState.classList.remove('hidden');
        lucide.createIcons();
        return;
    }

    emptyState.classList.add('hidden');
    const fallbackImg = "https://placehold.co/400x400/FAF0EE/C87D84?text=No+Image";

    grid.innerHTML = filtered.map(product => {
        const st = getStatusConfig(product.status);
        const isSoldOut = product.status === 'SOLD_OUT';
        const cartItem = state.cart.find(c => c.productId === product.id);
        const inCartQty = cartItem ? cartItem.qty : 0;

        return `
        <div class="bg-white rounded-2xl border border-boutique-border overflow-hidden shadow-boutique flex flex-col justify-between transition hover:border-boutique-rose ${isSoldOut && !state.isAdmin ? 'opacity-75' : ''}">
            <!-- Top Image & Badges -->
            <div>
                <div onclick="openProductDetail('${product.id}')" class="relative aspect-square bg-boutique-blush overflow-hidden cursor-pointer group">
                    <img src="${escapeHtml(product.image || fallbackImg)}" loading="lazy" 
                         onerror="this.onerror=null;this.src='${fallbackImg}';"
                         alt="${escapeHtml(product.name)}" 
                         class="w-full h-full object-cover transition duration-500 group-hover:scale-105 ${isSoldOut ? 'grayscale-[40%]' : ''}">
                    
                    <!-- Status Pill -->
                    <span class="absolute top-2 left-2 px-2 py-0.5 rounded-full text-[10px] font-semibold flex items-center gap-1 shadow-xs ${st.badgeClass}">
                        <span class="w-1.5 h-1.5 rounded-full ${st.dotClass}"></span>
                        ${st.label}
                    </span>

                    <!-- Size Pill -->
                    <span class="absolute bottom-2 right-2 bg-white/90 backdrop-blur-xs text-boutique-charcoal px-2 py-0.5 rounded-md text-[10px] font-semibold shadow-xs">
                        ${escapeHtml(product.size)}
                    </span>
                </div>

                <!-- Info -->
                <div class="p-3 pb-2">
                    <div class="flex items-center justify-between gap-1">
                        <span class="text-[10px] font-bold uppercase tracking-wider text-boutique-roseDark truncate">${escapeHtml(product.brand)}</span>
                        <span class="text-[10px] text-boutique-muted shrink-0">Còn: ${product.stock}</span>
                    </div>
                    <h3 onclick="openProductDetail('${product.id}')" class="text-xs sm:text-sm font-semibold text-boutique-charcoal mt-0.5 line-clamp-2 leading-snug cursor-pointer hover:text-boutique-roseDark">
                        ${escapeHtml(product.name)}
                    </h3>
                    ${product.note ? `<p class="text-[10px] text-boutique-muted mt-1 line-clamp-1 italic">${escapeHtml(product.note)}</p>` : ''}
                </div>
            </div>

            <!-- Price & Action Area -->
            <div class="px-3 pb-3 pt-1">
                <div class="flex items-center justify-between mb-2">
                    <span class="text-sm sm:text-base font-bold text-boutique-charcoal">${formatVND(product.price)}</span>
                </div>

                ${state.isAdmin ? `
                    <!-- ADMIN CONTROLS ON CARD -->
                    <div class="space-y-1.5 pt-1.5 border-t border-dashed border-boutique-border">
                        <div class="flex items-center justify-between gap-1">
                            <button onclick="cycleProductStatus('${product.id}')" title="Bấm đổi nhanh trạng thái" class="flex-1 py-1 px-1.5 rounded-lg text-[10px] font-semibold border border-boutique-border bg-boutique-cream hover:bg-boutique-blush text-boutique-charcoal truncate">
                                Đổi TT ↻
                            </button>
                            <div class="flex items-center border border-boutique-border rounded-lg bg-white">
                                <button onclick="adjustStock('${product.id}', -1)" class="px-2 py-0.5 text-xs font-bold text-boutique-muted hover:text-black">-</button>
                                <span class="text-[10px] font-bold px-1">${product.stock}</span>
                                <button onclick="adjustStock('${product.id}', 1)" class="px-2 py-0.5 text-xs font-bold text-boutique-muted hover:text-black">+</button>
                            </div>
                        </div>
                        <div class="grid grid-cols-2 gap-1">
                            <button onclick="openProductFormModal('${product.id}')" class="py-1.5 rounded-lg bg-amber-100 text-amber-900 text-[11px] font-semibold flex items-center justify-center gap-1 hover:bg-amber-200">
                                <i data-lucide="edit-3" class="w-3 h-3"></i> Sửa
                            </button>
                            <button onclick="deleteProduct('${product.id}')" class="py-1.5 rounded-lg bg-red-50 text-red-600 text-[11px] font-semibold flex items-center justify-center gap-1 hover:bg-red-100">
                                <i data-lucide="trash-2" class="w-3 h-3"></i> Xóa
                            </button>
                        </div>
                    </div>
                ` : `
                    <!-- CUSTOMER ADD TO CART BUTTON -->
                    ${isSoldOut ? `
                        <button disabled class="w-full py-2 rounded-xl bg-gray-100 text-gray-400 text-xs font-semibold cursor-not-allowed">
                            Tạm hết hàng
                        </button>
                    ` : inCartQty > 0 ? `
                        <div class="flex items-center justify-between bg-boutique-blush border border-boutique-rose rounded-xl p-1">
                            <button onclick="updateCartQty('${product.id}', -1)" class="w-7 h-7 rounded-lg bg-white text-boutique-charcoal font-bold flex items-center justify-center shadow-2xs active:scale-95">-</button>
                            <span class="text-xs font-bold text-boutique-charcoal">${inCartQty} trong giỏ</span>
                            <button onclick="updateCartQty('${product.id}', 1)" class="w-7 h-7 rounded-lg bg-boutique-roseDark text-white font-bold flex items-center justify-center shadow-2xs active:scale-95">+</button>
                        </div>
                    ` : `
                        <button onclick="addToCart('${product.id}')" class="w-full py-2 rounded-xl bg-boutique-blush hover:bg-boutique-roseDark text-boutique-charcoal hover:text-white text-xs font-semibold transition flex items-center justify-center gap-1.5 active:scale-95">
                            <i data-lucide="plus" class="w-3.5 h-3.5"></i>
                            <span>${product.status === 'PRE_ORDER' ? 'Đặt trước' : 'Chọn mua'}</span>
                        </button>
                    `}
                `}
            </div>
        </div>
        `;
    }).join('');

    lucide.createIcons();
}

// ==========================================
// 4. FILTER & SEARCH HANDLERS
// ==========================================
function handleSearch(val) {
    state.filters.search = val.trim().toLowerCase();
    const clearBtn = document.getElementById('clear-search-btn');
    if (state.filters.search) {
        clearBtn.classList.remove('hidden');
    } else {
        clearBtn.classList.add('hidden');
    }
    renderProducts();
}

function clearSearch() {
    document.getElementById('search-input').value = '';
    handleSearch('');
}

function setFilter(type, value) {
    state.filters[type] = value;

    if (type === 'status') {
        document.querySelectorAll('.status-pill').forEach(btn => {
            if (btn.dataset.status === value) {
                btn.className = "status-pill active px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition bg-boutique-charcoal text-white";
            } else {
                btn.className = "status-pill px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap transition bg-white border border-boutique-border text-boutique-charcoal hover:bg-boutique-blush";
            }
        });
    } else if (type === 'category') {
        document.querySelectorAll('.cat-pill').forEach(btn => {
            if (btn.dataset.cat === value) {
                btn.className = "cat-pill active px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition bg-boutique-roseDark text-white";
            } else {
                btn.className = "cat-pill px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition bg-boutique-blush/70 text-boutique-charcoal hover:bg-boutique-blush";
            }
        });
    } else if (type === 'brand') {
        renderBrandFilters();
    }

    renderProducts();
}

function handleSort(val) {
    state.filters.sort = val;
    renderProducts();
}

function resetAllFilters() {
    state.filters = { search: "", status: "ALL", category: "ALL", brand: "ALL", sort: "newest" };
    document.getElementById('search-input').value = '';
    document.getElementById('clear-search-btn').classList.add('hidden');
    setFilter('status', 'ALL');
    setFilter('category', 'ALL');
    renderBrandFilters();
    renderProducts();
}

// ==========================================
// 5. CUSTOMER DETAIL & CART LOGIC
// ==========================================
function openProductDetail(productId) {
    const p = state.products.find(item => item.id === productId);
    if (!p) return;

    const st = getStatusConfig(p.status);
    const fallbackImg = "https://placehold.co/500x500/FAF0EE/C87D84?text=No+Image";

    document.getElementById('detail-img').src = p.image || fallbackImg;
    const badge = document.getElementById('detail-status-badge');
    badge.className = `absolute top-3 left-3 px-3 py-1 rounded-full text-xs font-semibold shadow-sm ${st.badgeClass}`;
    badge.textContent = st.label;

    document.getElementById('detail-brand').textContent = p.brand;
    document.getElementById('detail-category').textContent = getCategoryLabel(p.category);
    document.getElementById('detail-name').textContent = p.name;
    document.getElementById('detail-price').textContent = formatVND(p.price);
    document.getElementById('detail-size').textContent = p.size;
    document.getElementById('detail-stock').textContent = p.status === 'SOLD_OUT' ? 'Hết hàng' : `${p.stock} sản phẩm`;
    document.getElementById('detail-note').textContent = p.note || 'Hàng chuẩn Auth đầy đủ bill';

    const addBtn = document.getElementById('detail-add-btn');
    if (p.status === 'SOLD_OUT') {
        addBtn.disabled = true;
        addBtn.className = "w-full py-3.5 rounded-2xl bg-gray-200 text-gray-500 font-semibold text-sm flex items-center justify-center gap-2 cursor-not-allowed";
        addBtn.innerHTML = `<span>Sản phẩm tạm hết hàng</span>`;
    } else {
        addBtn.disabled = false;
        addBtn.className = "w-full py-3.5 rounded-2xl bg-boutique-charcoal text-white font-semibold text-sm flex items-center justify-center gap-2 hover:bg-black transition";
        addBtn.innerHTML = `<i data-lucide="shopping-bag" class="w-4 h-4"></i><span>${p.status === 'PRE_ORDER' ? 'Đặt trước món này' : 'Thêm vào giỏ hàng'}</span>`;
        addBtn.onclick = () => {
            addToCart(p.id);
            closeModal('product-detail-modal');
        };
    }

    openModal('product-detail-modal');
    lucide.createIcons();
}

function addToCart(productId) {
    const p = state.products.find(item => item.id === productId);
    if (!p || p.status === 'SOLD_OUT') return;

    const existing = state.cart.find(c => c.productId === productId);
    if (existing) {
        if (existing.qty < p.stock || p.status === 'PRE_ORDER') {
            existing.qty += 1;
        } else {
            showToast(`Shop chỉ còn ${p.stock} sản phẩm này!`);
            return;
        }
    } else {
        state.cart.push({ productId, qty: 1 });
    }

    saveCartToStorage();
    updateCartUI();
    renderProducts();
    showToast(`Đã thêm "${p.name}" vào giỏ`);
}

function updateCartQty(productId, delta) {
    const idx = state.cart.findIndex(c => c.productId === productId);
    if (idx === -1) return;

    const p = state.products.find(item => item.id === productId);
    const newQty = state.cart[idx].qty + delta;

    if (newQty <= 0) {
        state.cart.splice(idx, 1);
    } else {
        if (p && p.status === 'IN_STOCK' && newQty > p.stock) {
            showToast(`Kho chỉ còn sẵn ${p.stock} món!`);
            return;
        }
        state.cart[idx].qty = newQty;
    }

    saveCartToStorage();
    updateCartUI();
    renderProducts();
    if (!document.getElementById('cart-modal').classList.contains('hidden')) {
        renderCartModalItems();
    }
}

function updateCartUI() {
    // Clean up cart items whose products were deleted
    state.cart = state.cart.filter(c => state.products.some(p => p.id === c.productId));
    
    let totalQty = 0;
    let totalPrice = 0;

    state.cart.forEach(item => {
        const p = state.products.find(prod => prod.id === item.productId);
        if (p) {
            totalQty += item.qty;
            totalPrice += p.price * item.qty;
        }
    });

    document.getElementById('header-cart-count').textContent = totalQty;
    document.getElementById('float-cart-qty').textContent = totalQty;
    document.getElementById('float-cart-total').textContent = formatVND(totalPrice);

    const floatBar = document.getElementById('floating-cart-bar');
    if (totalQty > 0 && !state.isAdmin) {
        floatBar.classList.remove('hidden');
    } else {
        floatBar.classList.add('hidden');
    }
}

function openCartModal() {
    renderCartModalItems();
    openModal('cart-modal');
}

function renderCartModalItems() {
    const container = document.getElementById('cart-items-container');
    const checkoutSection = document.getElementById('checkout-form-section');
    const footer = document.getElementById('cart-footer');

    if (state.cart.length === 0) {
        container.innerHTML = `
            <div class="text-center py-8">
                <div class="w-14 h-14 rounded-full bg-boutique-blush text-boutique-roseDark flex items-center justify-center mx-auto mb-3">
                    <i data-lucide="shopping-bag" class="w-6 h-6"></i>
                </div>
                <p class="text-sm font-semibold text-boutique-charcoal">Giỏ hàng đang trống</p>
                <p class="text-xs text-boutique-muted mt-1">Hãy chọn vài món mỹ phẩm mini xinh xắn nhé!</p>
            </div>
        `;
        checkoutSection.classList.add('hidden');
        footer.classList.add('hidden');
        lucide.createIcons();
        return;
    }

    checkoutSection.classList.remove('hidden');
    footer.classList.remove('hidden');

    let totalQty = 0;
    let totalPrice = 0;
    const fallbackImg = "https://placehold.co/100x100/FAF0EE/C87D84?text=Mini";

    container.innerHTML = state.cart.map(item => {
        const p = state.products.find(prod => prod.id === item.productId);
        if (!p) return '';
        totalQty += item.qty;
        totalPrice += p.price * item.qty;

        return `
        <div class="flex items-center gap-3 bg-boutique-cream p-2.5 rounded-2xl border border-boutique-border">
            <img src="${escapeHtml(p.image || fallbackImg)}" onerror="this.src='${fallbackImg}'" class="w-14 h-14 rounded-xl object-cover shrink-0 bg-white">
            <div class="flex-1 min-w-0">
                <span class="text-[10px] font-bold uppercase text-boutique-roseDark">${escapeHtml(p.brand)} • ${escapeHtml(p.size)}</span>
                <h4 class="text-xs font-semibold text-boutique-charcoal truncate">${escapeHtml(p.name)}</h4>
                <p class="text-xs font-bold text-boutique-charcoal mt-0.5">${formatVND(p.price)}</p>
            </div>
            <div class="flex items-center gap-1.5 bg-white border border-boutique-border rounded-xl p-1 shrink-0">
                <button onclick="updateCartQty('${p.id}', -1)" class="w-6 h-6 rounded-lg hover:bg-boutique-blush font-bold text-xs">-</button>
                <span class="text-xs font-bold w-5 text-center">${item.qty}</span>
                <button onclick="updateCartQty('${p.id}', 1)" class="w-6 h-6 rounded-lg hover:bg-boutique-blush font-bold text-xs">+</button>
            </div>
        </div>
        `;
    }).join('');

    document.getElementById('modal-cart-count').textContent = totalQty;
    document.getElementById('modal-cart-total').textContent = formatVND(totalPrice);
    lucide.createIcons();
}

function buildOrderSummaryText() {
    const name = document.getElementById('cust-name').value.trim();
    const phone = document.getElementById('cust-phone').value.trim();
    const address = document.getElementById('cust-address').value.trim();

    let total = 0;
    let lines = [];
    lines.push(`🛍️ ĐƠN ĐẶT HÀNG - ${state.settings.shopName.toUpperCase()}`);
    lines.push(`------------------------------`);

    state.cart.forEach((item, idx) => {
        const p = state.products.find(prod => prod.id === item.productId);
        if (p) {
            const sub = p.price * item.qty;
            total += sub;
            const tag = p.status === 'PRE_ORDER' ? ' [Đặt trước]' : '';
            lines.push(`${idx + 1}. [${p.brand}] ${p.name} (${p.size})${tag}`);
            lines.push(`   SL: ${item.qty} x ${formatVND(p.price)} = ${formatVND(sub)}`);
        }
    });

    lines.push(`------------------------------`);
    lines.push(`💰 TỔNG CỘNG: ${formatVND(total)}`);
    if (name || phone || address) {
        lines.push(`👤 Khách hàng: ${name || 'Chưa nhập'}`);
        if (phone) lines.push(`📞 SĐT: ${phone}`);
        if (address) lines.push(`📍 Địa chỉ: ${address}`);
    }
    return lines.join('\n');
}

function copyToClipboardSafe(text) {
    const helper = document.getElementById('clipboard-helper');
    helper.value = text;
    helper.select();
    helper.setSelectionRange(0, 99999);
    try {
        document.execCommand('copy');
        return true;
    } catch (err) {
        return false;
    }
}

function copyOrderToClipboard() {
    if (state.cart.length === 0) return;
    const text = buildOrderSummaryText();
    if (copyToClipboardSafe(text)) {
        showToast("Đã copy nội dung đơn hàng! Bạn có thể dán gửi cho shop.");
    } else {
        showToast("Không thể tự động copy, vui lòng thử lại.", true);
    }
}

function sendOrderViaZalo() {
    if (state.cart.length === 0) return;
    const text = buildOrderSummaryText();
    copyToClipboardSafe(text);
    
    const cleanPhone = (state.settings.zaloPhone || '').replace(/\D/g, '');
    showToast("Đã copy đơn hàng! Đang mở Zalo của shop...");

    setTimeout(() => {
        if (cleanPhone) {
            window.open(`https://zalo.me/${cleanPhone}`, '_blank');
        } else {
            window.open(`https://zalo.me`, '_blank');
        }
    }, 600);
}

// ==========================================
// 6. ADMIN AUTHENTICATION & MANAGEMENT
// ==========================================
function triggerAdminAccess() {
    if (state.isAdmin) {
        openAdminDashboard();
    } else {
        document.getElementById('pin-input').value = '';
        document.getElementById('pin-error').classList.add('hidden');
        openModal('pin-modal');
        setTimeout(() => document.getElementById('pin-input').focus(), 100);
    }
}

async function verifyPin() {
    const input = document.getElementById('pin-input').value.trim();
    const errEl = document.getElementById('pin-error');
    if (!input) return;
    try {
        await api('/api/admin/login', { method: 'POST', body: { pin: input } });
        state.isAdmin = true;
        closeModal('pin-modal');
        updateAdminModeUI();
        showToast("Đã mở khóa chế độ Quản lý kho!");
    } catch (e) {
        errEl.textContent = e.message;
        errEl.classList.remove('hidden');
    }
}

async function logoutAdmin() {
    try { await api('/api/admin/logout', { method: 'POST' }); } catch (e) { /* bỏ qua */ }
    state.isAdmin = false;
    closeModal('admin-dashboard-modal');
    updateAdminModeUI();
    showToast("Đã thoát chế độ Quản trị");
}

function updateAdminModeUI() {
    const badge = document.getElementById('admin-header-badge');
    const quickBar = document.getElementById('admin-quick-bar');
    const footerText = document.getElementById('footer-admin-text');

    if (state.isAdmin) {
        badge.classList.remove('hidden');
        badge.classList.add('inline-flex');
        quickBar.classList.remove('hidden');
        footerText.textContent = "Đang ở chế độ Quản trị";
    } else {
        badge.classList.add('hidden');
        badge.classList.remove('inline-flex');
        quickBar.classList.add('hidden');
        footerText.textContent = "Quản lý kho";
    }
    updateCartUI();
    renderProducts();
}

// Quick actions on Product Card (Admin) — cập nhật giao diện ngay, lỗi thì hoàn tác
async function patchProduct(id, changes) {
    const p = state.products.find(item => item.id === id);
    if (!p) return false;
    const backup = { ...p };
    Object.assign(p, changes, { updatedAt: Date.now() });
    renderProducts();
    try {
        const saved = await api(`/api/admin/products/${encodeURIComponent(id)}`, {
            method: 'PATCH',
            body: { status: p.status, stock: p.stock }
        });
        upsertProductInState(saved);
        return true;
    } catch (e) {
        upsertProductInState(backup);
        renderProducts();
        showToast(e.message, true);
        return false;
    }
}

async function cycleProductStatus(id) {
    const p = state.products.find(item => item.id === id);
    if (!p) return;
    const order = ['IN_STOCK', 'PRE_ORDER', 'SOLD_OUT'];
    const status = order[(order.indexOf(p.status) + 1) % order.length];
    let stock = p.stock;
    if (status === 'SOLD_OUT') stock = 0;
    if (status === 'IN_STOCK' && stock === 0) stock = 1;
    if (await patchProduct(id, { status, stock })) {
        showToast(`Đã đổi trạng thái: ${getStatusConfig(status).label}`);
    }
}

function adjustStock(id, delta) {
    const p = state.products.find(item => item.id === id);
    if (!p) return;
    const stock = Math.max(0, (Number(p.stock) || 0) + delta);
    let status = p.status;
    if (stock === 0 && status === 'IN_STOCK') status = 'SOLD_OUT';
    else if (stock > 0 && status === 'SOLD_OUT') status = 'IN_STOCK';
    patchProduct(id, { status, stock });
}

async function deleteProduct(id) {
    const p = state.products.find(item => item.id === id);
    if (!p) return;
    if (!confirm(`Xóa "${p.name}"?`)) return;
    try {
        await api(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.products = state.products.filter(item => item.id !== id);
        renderBrandFilters();
        renderProducts();
        updateCartUI();
        showToast(`Đã xóa "${p.name}"`);
    } catch (e) {
        showToast(e.message, true);
    }
}

// Add / Edit Product Modal
let pendingImageBlob = null;   // ảnh mới chọn, chưa upload
let currentImageKey = null;    // ảnh R2 hiện tại của sản phẩm đang sửa

function openProductFormModal(productId = null) {
    const form = document.getElementById('product-form');
    form.reset();
    pendingImageBlob = null;
    currentImageKey = null;
    const defaultPreview = "https://placehold.co/200x200/FAF0EE/C87D84?text=Preview";

    if (productId) {
        const p = state.products.find(item => item.id === productId);
        if (!p) return;
        document.getElementById('form-modal-title').textContent = "Chỉnh sửa sản phẩm";
        document.getElementById('prod-id').value = p.id;
        document.getElementById('prod-brand').value = p.brand;
        document.getElementById('prod-category').value = p.category;
        document.getElementById('prod-name').value = p.name;
        document.getElementById('prod-size').value = p.size;
        document.getElementById('prod-price').value = p.price;
        document.getElementById('prod-status').value = p.status;
        document.getElementById('prod-stock').value = p.stock;
        document.getElementById('prod-note').value = p.note || "";

        if (p.imageKey) {
            currentImageKey = p.imageKey;
            document.getElementById('prod-img-url').value = "";
        } else {
            document.getElementById('prod-img-url').value = p.image || "";
        }
        document.getElementById('prod-img-preview').src = p.image || defaultPreview;
    } else {
        document.getElementById('form-modal-title').textContent = "Thêm sản phẩm mới";
        document.getElementById('prod-id').value = "";
        document.getElementById('prod-img-preview').src = defaultPreview;
    }

    openModal('product-form-modal');
}

function handleImageUpload(event) {
    const file = event.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = function(e) {
        const img = new Image();
        img.onload = function() {
            const canvas = document.createElement('canvas');
            const MAX_SIZE = 800; // đủ nét cho ảnh chi tiết, vẫn nhẹ
            let width = img.width;
            let height = img.height;

            if (width > height) {
                if (width > MAX_SIZE) {
                    height *= MAX_SIZE / width;
                    width = MAX_SIZE;
                }
            } else {
                if (height > MAX_SIZE) {
                    width *= MAX_SIZE / height;
                    height = MAX_SIZE;
                }
            }

            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);

            canvas.toBlob(blob => {
                if (!blob) return showToast("Không xử lý được ảnh này", true);
                pendingImageBlob = blob;
                currentImageKey = null;
                document.getElementById('prod-img-preview').src = URL.createObjectURL(blob);
                document.getElementById('prod-img-url').value = "";
            }, 'image/webp', 0.82);
        };
        img.src = e.target.result;
    };
    reader.readAsDataURL(file);
}

function previewImageUrl(url) {
    if (url.trim()) {
        pendingImageBlob = null;
        currentImageKey = null;
        document.getElementById('prod-img-preview').src = url.trim();
    }
}

async function saveProduct(event) {
    event.preventDefault();
    const id = document.getElementById('prod-id').value;
    const submitBtn = document.querySelector('button[type="submit"][form="product-form"]') || event.target.querySelector('button[type="submit"]');
    const body = {
        brand: document.getElementById('prod-brand').value.trim(),
        category: document.getElementById('prod-category').value,
        name: document.getElementById('prod-name').value.trim(),
        size: document.getElementById('prod-size').value.trim(),
        price: Number(document.getElementById('prod-price').value) || 0,
        status: document.getElementById('prod-status').value,
        stock: Number(document.getElementById('prod-stock').value) || 0,
        note: document.getElementById('prod-note').value.trim(),
        imageKey: currentImageKey,
        imageUrl: document.getElementById('prod-img-url').value.trim()
    };

    if (submitBtn) submitBtn.disabled = true;
    try {
        if (pendingImageBlob) {
            const up = await api('/api/admin/upload', {
                method: 'POST',
                body: pendingImageBlob,
                headers: { 'Content-Type': pendingImageBlob.type || 'image/webp' }
            });
            body.imageKey = up.key;
            body.imageUrl = '';
        }
        if (!body.imageKey && !body.imageUrl) {
            body.imageUrl = "https://placehold.co/400x400/FAF0EE/C87D84?text=" + encodeURIComponent(body.brand);
        }

        const saved = id
            ? await api(`/api/admin/products/${encodeURIComponent(id)}`, { method: 'PUT', body })
            : await api('/api/admin/products', { method: 'POST', body });
        upsertProductInState(saved);
        pendingImageBlob = null;
        showToast(id ? "Đã cập nhật sản phẩm!" : "Đã thêm sản phẩm mới!");
        renderBrandFilters();
        renderProducts();
        closeModal('product-form-modal');
    } catch (e) {
        showToast(e.message, true);
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
}

// Admin Settings & Backup
function openAdminDashboard() {
    document.getElementById('set-shop-name').value = state.settings.shopName;
    document.getElementById('set-shop-desc').value = state.settings.shopDesc;
    document.getElementById('set-shop-zalo').value = state.settings.zaloPhone;
    document.getElementById('set-admin-pin').value = '';
    document.getElementById('set-promo-text').value = state.settings.promoText;
    openModal('admin-dashboard-modal');    loadStorageUsage();
}

async function loadStorageUsage() {
    const el = document.getElementById('storage-usage');
    try {
        const u = await api('/api/admin/storage');
        el.textContent = `Kho ảnh: ${u.totalMB} / ${u.maxTotalMB} MB (${u.images} ảnh) • 24h qua: ${u.dailyUploads}/${u.maxDailyUploads} lượt, ${u.dailyMB}/${u.maxDailyMB} MB`;
    } catch (e) {
        el.textContent = 'Không tải được thông tin dung lượng';
    }
}

async function saveShopSettings() {
    const newPin = document.getElementById('set-admin-pin').value.trim();
    if (newPin && !/^\d{4,12}$/.test(newPin)) {
        showToast("PIN mới phải gồm 4–12 chữ số", true);
        return;
    }
    try {
        const res = await api('/api/admin/settings', {
            method: 'PUT',
            body: {
                shopName: document.getElementById('set-shop-name').value.trim(),
                shopDesc: document.getElementById('set-shop-desc').value.trim(),
                zaloPhone: document.getElementById('set-shop-zalo').value.trim(),
                promoText: document.getElementById('set-promo-text').value.trim(),
                newPin
            }
        });
        state.settings = res.settings;
        applyShopSettingsUI();
        closeModal('admin-dashboard-modal');
        showToast(res.pinChanged ? "Đã lưu cài đặt & đổi mã PIN!" : "Đã lưu cài đặt cửa hàng!");
    } catch (e) {
        showToast(e.message, true);
    }
}

async function exportDataJson() {
    try {
        const payload = await api('/api/admin/export');
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `kho-my-pham-mini-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
        showToast("Đã tải file sao lưu JSON!");
    } catch (e) {
        showToast(e.message, true);
    }
}

function importDataJson(event) {
    const input = event.target;
    const file = input.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function(e) {
        input.value = '';
        let parsed;
        try {
            parsed = JSON.parse(e.target.result);
        } catch (err) {
            return showToast("Lỗi đọc file sao lưu!", true);
        }
        if (!parsed.products || !Array.isArray(parsed.products)) {
            return showToast("File JSON không đúng định dạng!", true);
        }
        if (!confirm(`Nạp ${parsed.products.length} sản phẩm và THAY THẾ toàn bộ sản phẩm hiện tại?`)) return;
        showToast("Đang nạp dữ liệu...");
        try {
            const res = await api('/api/admin/import', { method: 'POST', body: parsed });
            await loadState();
            applyShopSettingsUI();
            renderBrandFilters();
            renderProducts();
            updateCartUI();
            closeModal('admin-dashboard-modal');
            showToast(`Đã nạp ${res.imported} sản phẩm` + (res.imageFailed ? ` (${res.imageFailed} ảnh không lưu được — kho ảnh đầy hoặc ảnh lỗi)` : '!'), !!res.imageFailed);
        } catch (err) {
            showToast(err.message, true);
        }
    };
    reader.readAsText(file);
}

async function copyRawDataCode() {
    try {
        const payload = await api('/api/admin/export');
        if (copyToClipboardSafe(JSON.stringify(payload))) {
            showToast("Đã copy toàn bộ mã dữ liệu vào bộ nhớ tạm!");
        }
    } catch (e) {
        showToast(e.message, true);
    }
}

// ==========================================
// 7. MODAL & TOAST UTILITIES
// ==========================================
function openModal(id) {
    document.getElementById(id).classList.remove('hidden');
    document.body.style.overflow = 'hidden';
}

function closeModal(id) {
    document.getElementById(id).classList.add('hidden');
    document.body.style.overflow = '';
}

let toastTimeout;
function showToast(message, isError = false) {
    const container = document.getElementById('toast-container');
    const msgEl = document.getElementById('toast-message');
    const box = document.getElementById('toast-box');

    msgEl.textContent = message;
    if (isError) {
        box.classList.remove('bg-boutique-charcoal');
        box.classList.add('bg-red-600');
    } else {
        box.classList.add('bg-boutique-charcoal');
        box.classList.remove('bg-red-600');
    }

    container.classList.remove('opacity-0', 'translate-y-[-10px]');
    container.classList.add('opacity-100', 'translate-y-0');

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => {
        container.classList.add('opacity-0', 'translate-y-[-10px]');
        container.classList.remove('opacity-100', 'translate-y-0');
    }, 2600);
}
