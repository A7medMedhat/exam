// ==========================================
// 1. API Handler
// ==========================================
class APIHandler {
    constructor() {
        // Primary (assignment) API base
        this.baseUrl = "https://nutriplan-api.vercel.app/api/";

        // Fallback public APIs (keeps the demo usable if the assignment API is down)
        this.mealsUrl = "https://www.themealdb.com/api/json/v1/1/";
        this.productSearchUrl = "https://world.openfoodfacts.org/cgi/search.pl";
        this.productBarcodeUrl = "https://world.openfoodfacts.org/api/v0/product/";
    }

    async _tryJson(url, opts) {
        const res = await fetch(url, opts);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return await res.json();
    }

    async _tryManyJson(urls, opts) {
        // Tries a list of URLs and returns the first JSON response that succeeds.
        // Useful because the assignment API endpoint names may differ from our guesses.
        let lastErr;
        for (const url of urls) {
            try {
                return await this._tryJson(url, opts);
            } catch (e) {
                lastErr = e;
            }
        }
        throw lastErr || new Error('All endpoints failed');
    }

    _unwrapList(data) {
        // Accepts multiple common response shapes.
        if (!data) return [];
        if (Array.isArray(data)) return data;
        return data.data || data.items || data.results || data.recipes || data.products || [];
    }

    _normalizeProduct(p) {
        // Normalize different product shapes (NutriPlan API vs OpenFoodFacts)
        if (!p) return null;
        const nutriments = p.nutriments || p.nutrition || p.macros || {};
        return {
            name: p.product_name || p.name || p.title || 'Unknown Product',
            image:
                p.image_front_small_url ||
                p.image_front_url ||
                p.image ||
                p.thumbnail ||
                'https://via.placeholder.com/150?text=No+Image',
            brand: p.brands || p.brand || p.manufacturer || 'Unknown Brand',
            nutriscore: (p.nutriscore_grade || p.nutriScore || p.nutriscore || '').toString().toUpperCase() || '?',
            nutriments: {
                kcal_100g:
                    nutriments['energy-kcal_100g'] ??
                    nutriments.kcal_100g ??
                    nutriments.kcal ??
                    nutriments.calories ??
                    0,
                proteins_100g: nutriments.proteins_100g ?? nutriments.protein ?? nutriments.proteins ?? 0,
                carbs_100g:
                    nutriments.carbohydrates_100g ??
                    nutriments.carbs ??
                    nutriments.carbohydrates ??
                    0,
                fat_100g: nutriments.fat_100g ?? nutriments.fat ?? 0,
            },
        };
    }

    async getMeals(query = "") {
        // 1) Try assignment API
        // Expected shape (best-effort): { data: [...] } OR [...] 
        try {
            const data = await this._tryJson(`${this.baseUrl}recipes?search=${encodeURIComponent(query || '')}`);
            return Array.isArray(data) ? data : (data.data || data.recipes || []);
        } catch (_) {
            // 2) Fallback: MealDB
            const endpoint = query ? `search.php?s=${query}` : `search.php?s=`;
            try {
                const data = await this._tryJson(this.mealsUrl + endpoint);
                return data.meals || [];
            } catch (error) {
                console.error("Error fetching meals:", error);
                return [];
            }
        }
    }

    async getCategories() {
        // Assignment API (best-effort): /meal-types or /categories
        try {
            const data = await this._tryJson(`${this.baseUrl}meal-types`);
            return Array.isArray(data) ? data : (data.data || data.mealTypes || []);
        } catch (_) {
            try {
                const data = await this._tryJson(`${this.mealsUrl}categories.php`);
                return data.categories || [];
            } catch (error) { return []; }
        }
    }

    async getAreas() {
        // Assignment API (best-effort): /cuisines
        try {
            const data = await this._tryJson(`${this.baseUrl}cuisines`);
            return Array.isArray(data) ? data : (data.data || data.cuisines || []);
        } catch (_) {
            try {
                const data = await this._tryJson(`${this.mealsUrl}list.php?a=list`);
                return data.meals || [];
            } catch (e) {
                return [];
            }
        }
    }

    async getMealsByCategory(category) {
        // Assignment API (best-effort)
        try {
            const data = await this._tryJson(`${this.baseUrl}recipes?mealType=${encodeURIComponent(category)}`);
            return Array.isArray(data) ? data : (data.data || data.recipes || []);
        } catch (_) {
            try {
                const data = await this._tryJson(`${this.mealsUrl}filter.php?c=${encodeURIComponent(category)}`);
                return data.meals || [];
            } catch (error) { return []; }
        }
    }

    async getMealsByArea(area) {
        try {
            const data = await this._tryJson(`${this.baseUrl}recipes?cuisine=${encodeURIComponent(area)}`);
            return Array.isArray(data) ? data : (data.data || data.recipes || []);
        } catch (_) {
            try {
                const data = await this._tryJson(`${this.mealsUrl}filter.php?a=${encodeURIComponent(area)}`);
                return data.meals || [];
            } catch (error) { return []; }
        }
    }

    async getMealDetails(id) {
        try {
            const res = await fetch(`${this.mealsUrl}lookup.php?i=${id}`);
            const data = await res.json();
            return data.meals ? data.meals[0] : null;
        } catch (error) { return null; }
    }

    // --- New Product Logic ---
    
    // Search by Name
    async searchProductsByName(query) {
        const q = encodeURIComponent(query || '');

        // 1) Try NutriPlan assignment API (best-effort: multiple common endpoint patterns)
        try {
            const data = await this._tryManyJson([
                `${this.baseUrl}products?search=${q}`,
                `${this.baseUrl}products?query=${q}`,
                `${this.baseUrl}products/search?query=${q}`,
                `${this.baseUrl}products/search?search=${q}`,
                `${this.baseUrl}scanner/search?query=${q}`,
            ]);
            const list = this._unwrapList(data).map((p) => this._normalizeProduct(p)).filter(Boolean);
            if (list.length) return list;
        } catch (_) {
            // ignore and fallback
        }

        // 2) Fallback: OpenFoodFacts
        try {
            const res = await fetch(
                `${this.productSearchUrl}?search_terms=${q}&search_simple=1&action=process&json=1&page_size=20`
            );
            const data = await res.json();
            return (data.products || []).map((p) => this._normalizeProduct(p)).filter(Boolean);
        } catch (error) {
            return [];
        }
    }

    // Search by Barcode
    async searchProductByBarcode(barcode) {
        const code = encodeURIComponent(String(barcode || '').trim());

        // 1) Try NutriPlan assignment API
        try {
            const data = await this._tryManyJson([
                `${this.baseUrl}products/barcode/${code}`,
                `${this.baseUrl}products/${code}`,
                `${this.baseUrl}scanner/barcode/${code}`,
                `${this.baseUrl}scanner/${code}`,
            ]);

            // some APIs return { product: {...} }
            const product = data.product || data.data || data;
            const norm = this._normalizeProduct(product);
            return norm ? [norm] : [];
        } catch (_) {
            // ignore and fallback
        }

        // 2) Fallback: OpenFoodFacts
        try {
            const res = await fetch(`${this.productBarcodeUrl}${code}.json`);
            const data = await res.json();
            if (data.status !== 1) return [];
            const norm = this._normalizeProduct(data.product);
            return norm ? [norm] : [];
        } catch (error) {
            return [];
        }
    }

    // Search by Category (OpenFoodFacts)
    async searchProductsByCategory(category) {
        const cat = encodeURIComponent(category || '');

        // 1) Try NutriPlan assignment API
        try {
            const data = await this._tryManyJson([
                `${this.baseUrl}products?category=${cat}`,
                `${this.baseUrl}products?tag=${cat}`,
                `${this.baseUrl}products/category/${cat}`,
                `${this.baseUrl}scanner/category/${cat}`,
            ]);
            const list = this._unwrapList(data).map((p) => this._normalizeProduct(p)).filter(Boolean);
            if (list.length) return list;
        } catch (_) {
            // ignore
        }

        // 2) Fallback: OpenFoodFacts
        try {
            const res = await fetch(
                `${this.productSearchUrl}?tagtype_0=categories&tag_contains_0=contains&tag_0=${cat}&json=1&page_size=20`
            );
            const data = await res.json();
            return (data.products || []).map((p) => this._normalizeProduct(p)).filter(Boolean);
        } catch (error) {
            return [];
        }
    }
}

// ==========================================
// 1.5 Toast Notifications (matches demo UX)
// ==========================================
class ToastManager {
    static root() {
        return document.getElementById('toast-container');
    }

    /**
     * @param {'success'|'error'|'info'} type
     * @param {string} title
     * @param {string} message
     */
    static show(type, title, message) {
        const root = this.root();
        if (!root) return;

        const iconMap = {
            success: 'fa-circle-check',
            error: 'fa-circle-xmark',
            info: 'fa-circle-info'
        };

        const accentMap = {
            success: 'border-emerald-200 bg-white',
            error: 'border-red-200 bg-white',
            info: 'border-blue-200 bg-white'
        };

        const iconColorMap = {
            success: 'text-emerald-600',
            error: 'text-red-600',
            info: 'text-blue-600'
        };

        const el = document.createElement('div');
        el.className = `toast pointer-events-auto w-[340px] max-w-[90vw] border ${accentMap[type] || accentMap.info} shadow-lg rounded-2xl overflow-hidden`;
        el.innerHTML = `
          <div class="p-4 flex gap-3 items-start">
            <div class="mt-0.5 ${iconColorMap[type] || iconColorMap.info}">
              <i class="fa-solid ${iconMap[type] || iconMap.info} text-lg"></i>
            </div>
            <div class="min-w-0">
              <p class="font-bold text-gray-900 leading-tight">${this.escape(title)}</p>
              <p class="text-sm text-gray-600 mt-0.5 leading-snug">${this.escape(message)}</p>
            </div>
            <button class="ml-auto text-gray-400 hover:text-gray-700" aria-label="Dismiss">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>`;

        const btn = el.querySelector('button');
        btn?.addEventListener('click', () => this.dismiss(el));

        root.appendChild(el);
        // auto dismiss
        setTimeout(() => this.dismiss(el), 3200);
    }

    static dismiss(el) {
        if (!el || el.classList.contains('toast-leave')) return;
        el.classList.add('toast-leave');
        setTimeout(() => el.remove(), 240);
    }

    static escape(str) {
        return String(str)
            .replaceAll('&', '&amp;')
            .replaceAll('<', '&lt;')
            .replaceAll('>', '&gt;')
            .replaceAll('"', '&quot;')
            .replaceAll("'", '&#039;');
    }
}

// ==========================================
// 2. Storage Manager & Popup Logic
// ==========================================
class StorageManager {
    static getLog() {
        return JSON.parse(localStorage.getItem('foodLog')) || [];
    }

    static addMeal(meal) {
        const log = this.getLog();
        meal.dateAdded = new Date().toISOString().split('T')[0];
        meal.id = Date.now();
        log.push(meal);
        localStorage.setItem('foodLog', JSON.stringify(log));

        // Toast (non-blocking, matches reference)
        ToastManager.show('success', 'Added to Log', `${meal.name} was added successfully.`);

        // SweetAlert (fallback / accessibility)
        if (typeof Swal !== 'undefined') {
            Swal.fire({
                title: 'Added to Log!',
                text: `${meal.name} has been successfully added.`,
                icon: 'success',
                showConfirmButton: false,
                timer: 1700,
                timerProgressBar: true,
                position: 'center',
                showClass: { popup: 'animate__animated animate__zoomIn' },
                hideClass: { popup: 'animate__animated animate__fadeOut' },
                background: '#fff',
                iconColor: '#10b981'
            });
        }
    }

    static clearLog() {
        localStorage.removeItem('foodLog');
    }

    static getTodayTotals() {
        const log = this.getLog();
        const today = new Date().toISOString().split('T')[0];
        const todayMeals = log.filter(m => m.dateAdded === today);

        return todayMeals.reduce((acc, curr) => ({
            calories: acc.calories + (curr.calories || 0),
            protein: acc.protein + (curr.protein || 0),
            carbs: acc.carbs + (curr.carbs || 0),
            fat: acc.fat + (curr.fat || 0)
        }), { calories: 0, protein: 0, carbs: 0, fat: 0 });
    }
}

// ==========================================
// 3. UI Class
// ==========================================
class UI {
    constructor() {
        this.recipesGrid = document.getElementById('recipes-grid');
        this.productsGrid = document.getElementById('products-grid');
        this.cuisinesContainer = document.getElementById('cuisines-container');
        this.mealTypesContainer = document.getElementById('mealtypes-container');
        this.loggedItemsList = document.getElementById('logged-items-list');
    }

    updateActiveLink(pageId) {
        document.querySelectorAll('.nav-link').forEach(link => {
            link.classList.remove('bg-emerald-50', 'text-emerald-600');
            link.classList.add('text-gray-600');
        });
        
        const targetId = pageId.startsWith('details') ? 'home' : pageId;
        const activeLink = document.querySelector(`a[href="#${targetId}"]`);
        
        if (activeLink) {
            activeLink.classList.remove('text-gray-600');
            activeLink.classList.add('bg-emerald-50', 'text-emerald-600');
        }
    }

    // --- Recipe Display ---
    displayCuisines(areas) {
        if (!this.cuisinesContainer) return;

        // Normalize MealDB format: [{strArea: 'Canadian'}]
        const list = (areas || []).map(a => a.strArea || a.name || a.cuisine || a);
        const unique = Array.from(new Set(list.filter(Boolean)));

        const chips = [
            { label: 'All Cuisines', value: '' },
            ...unique.slice(0, 12).map(x => ({ label: x, value: x }))
        ];

        this.cuisinesContainer.innerHTML = chips.map((c, idx) => `
          <button
            class="cuisine-chip px-4 py-2 rounded-full text-sm font-semibold border transition whitespace-nowrap ${idx === 0 ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-gray-50 text-gray-700 border-gray-200 hover:bg-white'}"
            data-cuisine="${ToastManager.escape(c.value)}"
          >${ToastManager.escape(c.label)}</button>
        `).join('');
    }

    displayMealTypes(categories) {
        if (!this.mealTypesContainer) return;

        const palette = [
            'bg-rose-50 border-rose-200',
            'bg-amber-50 border-amber-200',
            'bg-pink-50 border-pink-200',
            'bg-orange-50 border-orange-200',
            'bg-slate-50 border-slate-200',
            'bg-yellow-50 border-yellow-200',
            'bg-red-50 border-red-200',
            'bg-sky-50 border-sky-200',
            'bg-emerald-50 border-emerald-200',
            'bg-teal-50 border-teal-200',
            'bg-green-50 border-green-200',
            'bg-lime-50 border-lime-200'
        ];
        const iconMap = {
            Beef: 'fa-drumstick-bite',
            Chicken: 'fa-drumstick-bite',
            Dessert: 'fa-cake-candles',
            Lamb: 'fa-burger',
            Miscellaneous: 'fa-box',
            Pasta: 'fa-bowl-food',
            Pork: 'fa-bacon',
            Seafood: 'fa-fish',
            Side: 'fa-utensils',
            Starter: 'fa-seedling',
            Vegan: 'fa-leaf',
            Vegetarian: 'fa-carrot'
        };

        const cats = (categories || []).map(c => ({
            name: c.strCategory || c.name || c.title || c,
            thumb: c.strCategoryThumb || c.image || null
        })).filter(c => c.name);

        this.mealTypesContainer.innerHTML = cats.slice(0, 12).map((cat, idx) => {
            const p = palette[idx % palette.length];
            const icon = iconMap[cat.name] || 'fa-utensils';
            return `
              <button
                class="mealtype-card flex items-center gap-3 p-4 rounded-2xl border ${p} hover:shadow-sm transition"
                data-mealtype="${ToastManager.escape(cat.name)}"
              >
                <div class="w-10 h-10 rounded-xl bg-white shadow-sm border border-gray-100 flex items-center justify-center">
                  <i class="fa-solid ${icon} text-emerald-700"></i>
                </div>
                <span class="font-semibold text-gray-900 text-sm">${ToastManager.escape(cat.name)}</span>
              </button>
            `;
        }).join('');
    }

    displayMeals(meals, { layout = 'grid' } = {}) {
        const countEl = document.getElementById('recipes-count');
        if (countEl) countEl.innerText = meals ? `Showing ${meals.length} recipes` : 'No recipes found';

        if (!this.recipesGrid) return;
        if (!meals || meals.length === 0) {
            this.recipesGrid.innerHTML = `<div class="col-span-full text-center py-10 text-gray-400">No recipes found.</div>`;
            return;
        }

        // Layout classes
        if (layout === 'list') {
            this.recipesGrid.className = 'grid grid-cols-1 gap-4';
        } else {
            this.recipesGrid.className = 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6';
        }

        const norm = (m) => {
            const id = m.idMeal || m.id || m._id || m.uuid;
            const title = m.strMeal || m.name || m.title || 'Recipe';
            const image = m.strMealThumb || m.image || m.thumbnail || m.photo || '';
            const mealType = m.strCategory || m.mealType || m.category || 'Recipe';
            const cuisine = m.strArea || m.cuisine || m.area || 'Global';
            const desc = (m.description || m.summary || m.strInstructions || '').toString();
            const tagsRaw = m.tags || m.strTags || [];
            const tags = Array.isArray(tagsRaw)
                ? tagsRaw
                : String(tagsRaw).split(',').map(x => x.trim()).filter(Boolean);
            return { id, title, image, mealType, cuisine, desc, tags };
        };

        this.recipesGrid.innerHTML = meals.map((m) => {
            const meal = norm(m);
            const id = ToastManager.escape(meal.id);
            const title = ToastManager.escape(meal.title);
            const img = ToastManager.escape(meal.image);
            const mealType = ToastManager.escape(meal.mealType);
            const cuisine = ToastManager.escape(meal.cuisine);
            const snippet = ToastManager.escape(meal.desc.replace(/\s+/g, ' ').trim().slice(0, 120));
            const tagChips = (meal.tags || []).slice(0, 3).map(t => `<span class="px-2 py-1 rounded-full text-[11px] font-semibold bg-white/90 backdrop-blur border border-gray-200">${ToastManager.escape(t).toUpperCase()}</span>`).join('');

            if (layout === 'list') {
                return `
                  <div class="bg-white rounded-2xl overflow-hidden border border-gray-100 shadow-sm hover:shadow-md transition cursor-pointer" onclick="location.hash='details/${id}'">
                    <div class="flex gap-4 p-4">
                      <div class="w-36 h-24 rounded-xl overflow-hidden bg-gray-100 flex-shrink-0">
                        <img src="${img}" alt="${title}" class="w-full h-full object-cover" />
                      </div>
                      <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-2 text-xs text-gray-500 mb-2">
                          <span class="inline-flex items-center gap-1"><i class="fa-solid fa-utensils text-emerald-600"></i> ${mealType}</span>
                          <span class="inline-flex items-center gap-1"><i class="fa-solid fa-earth-africa text-emerald-600"></i> ${cuisine}</span>
                        </div>
                        <h3 class="text-base font-bold text-gray-900 truncate">${title}</h3>
                        <p class="text-sm text-gray-500 mt-1 line-clamp-2">${snippet}</p>
                      </div>
                    </div>
                  </div>
                `;
            }

            return `
              <div class="bg-white rounded-2xl overflow-hidden shadow-sm hover:shadow-xl transition-all duration-300 cursor-pointer border border-gray-100 group" onclick="location.hash='details/${id}'">
                <div class="relative h-44 overflow-hidden bg-gray-100">
                  <img class="w-full h-full object-cover group-hover:scale-110 transition-transform duration-700" src="${img}" alt="${title}">
                  <div class="absolute bottom-3 left-3 flex gap-2">${tagChips || `<span class="px-2 py-1 rounded-full text-[11px] font-semibold bg-white/90 backdrop-blur border border-gray-200">${mealType}</span>`}</div>
                </div>
                <div class="p-4">
                  <h3 class="text-base font-bold text-gray-900 mb-1 line-clamp-1 group-hover:text-emerald-700 transition">${title}</h3>
                  <p class="text-sm text-gray-500 line-clamp-2">${snippet}</p>
                  <div class="mt-3 flex items-center justify-between text-xs text-gray-500">
                    <span class="inline-flex items-center gap-1"><i class="fa-solid fa-utensils text-emerald-600"></i> ${mealType}</span>
                    <span class="inline-flex items-center gap-1"><i class="fa-solid fa-earth-africa text-emerald-600"></i> ${cuisine}</span>
                  </div>
                </div>
              </div>
            `;
        }).join('');
    }

    // --- Meal Details ---
    displayMealDetails(meal) {
        // Hero
        const img = document.getElementById('detail-img');
        if (img) img.src = meal.strMealThumb;
        const title = document.getElementById('detail-title');
        if (title) title.innerText = meal.strMeal;
        const area = document.getElementById('detail-area');
        if (area) area.innerText = [meal.strArea, meal.strCategory].filter(Boolean).join(' • ');

        // Ingredients (MealDB pattern: strIngredient1..20)
        const ingredientsEl = document.getElementById('detail-ingredients');
        if (ingredientsEl) {
            const items = [];
            for (let i = 1; i <= 20; i++) {
                const ing = meal[`strIngredient${i}`];
                const meas = meal[`strMeasure${i}`];
                if (!ing || !String(ing).trim()) continue;
                items.push({
                    ingredient: String(ing).trim(),
                    measure: meas ? String(meas).trim() : ''
                });
            }

            ingredientsEl.innerHTML = items.length
                ? items
                    .map(it => `
                      <li class="flex items-start justify-between gap-3">
                        <span class="font-semibold text-gray-800">${ToastManager.escape(it.ingredient)}</span>
                        <span class="text-gray-500">${ToastManager.escape(it.measure)}</span>
                      </li>`)
                    .join('')
                : '<li class="text-gray-500">No ingredients available.</li>';
        }

        // Instructions
        const instructionsEl = document.getElementById('detail-instructions');
        if (instructionsEl) instructionsEl.innerText = meal.strInstructions || 'No instructions available.';

        // YouTube
        const youtubeEl = document.getElementById('detail-youtube');
        if (youtubeEl) {
            if (meal.strYoutube) {
                youtubeEl.href = meal.strYoutube;
                youtubeEl.classList.remove('hidden');
            } else {
                youtubeEl.href = '#';
                youtubeEl.classList.add('hidden');
            }
        }

        // Add to Log
        const logBtn = document.getElementById('log-meal-btn');
        if (logBtn) {
            const newBtn = logBtn.cloneNode(true);
            logBtn.parentNode.replaceChild(newBtn, logBtn);
            newBtn.onclick = () => {
                // This demo UI doesn't have real nutrition per recipe; keep deterministic pseudo-values.
                const seed = (meal.idMeal || '0').split('').reduce((a, c) => a + c.charCodeAt(0), 0);
                const nutrition = {
                    name: meal.strMeal,
                    calories: 320 + (seed % 220),
                    protein: 12 + (seed % 30),
                    carbs: 18 + (seed % 50),
                    fat: 8 + (seed % 18)
                };
                StorageManager.addMeal(nutrition);
            };
        }
    }

    // --- Product Scanner Display (Matches Image) ---
    displayProducts(products) {
        if(!this.productsGrid) return;

        if (!products || products.length === 0) {
            this.productsGrid.innerHTML = `
                 <div class="col-span-full flex flex-col items-center justify-center py-12 text-gray-400">
                    <div class="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center mb-4">
                        <i class="fa-solid fa-box-open text-3xl text-gray-300"></i>
                    </div>
                    <p class="font-medium">No products found</p>
                    <p class="text-sm">Try a different search term or barcode</p>
                 </div>`;
            return;
        }

        this.productsGrid.innerHTML = products.map(p => {
            // Support both OpenFoodFacts raw shape and our normalized shape
            const name = p.name || p.product_name || "Unknown Product";
            const img = p.image || p.image_front_small_url || p.image_front_url || "https://via.placeholder.com/150?text=No+Image";
            const brand = p.brand || p.brands || "Unknown Brand";
            const nutriscore = (p.nutriscore || (p.nutriscore_grade ? p.nutriscore_grade.toUpperCase() : '?')) || '?';
            
            // Color code Nutri-score
            const scoreColors = { 'A': 'bg-[#038141]', 'B': 'bg-[#85BB2F]', 'C': 'bg-[#FECB02]', 'D': 'bg-[#EE8100]', 'E': 'bg-[#E63E11]' };
            const badgeColor = scoreColors[nutriscore] || 'bg-gray-400';

            // OpenFoodFacts: nutriments.energy-kcal_100g ...
            // Normalized: nutriments.kcal_100g ...
            const nm = p.nutriments || {};
            const cals = nm['energy-kcal_100g'] ?? nm.kcal_100g ?? nm.kcal ?? nm.calories ?? 0;
            const prot = nm.proteins_100g ?? nm.protein ?? nm.proteins ?? 0;
            const carbs = nm.carbohydrates_100g ?? nm.carbs_100g ?? nm.carbs ?? nm.carbohydrates ?? 0;
            const fat = nm.fat_100g ?? nm.fat ?? 0;

            // Prepare data for "Add" button
            const safeData = encodeURIComponent(JSON.stringify({
                name: name,
                calories: Math.round(cals),
                protein: Math.round(prot),
                carbs: Math.round(carbs),
                fat: Math.round(fat)
            }));

            return `
            <div class="bg-white rounded-xl border border-gray-200 shadow-sm p-4 flex gap-4 hover:shadow-md transition">
                <div class="relative w-24 h-24 flex-shrink-0">
                    <img src="${img}" class="w-full h-full object-contain bg-gray-50 rounded-lg">
                    <span class="absolute -top-2 -left-2 w-6 h-6 flex items-center justify-center text-xs font-bold text-white rounded-full ${badgeColor} border-2 border-white">
                        ${nutriscore}
                    </span>
                </div>
                <div class="flex-1 flex flex-col justify-between">
                    <div>
                        <h4 class="font-bold text-gray-900 line-clamp-2 leading-tight">${name}</h4>
                        <p class="text-xs text-gray-500 mt-1">${brand}</p>
                    </div>
                    
                    <div class="flex items-center justify-between mt-3">
                        <span class="text-sm font-bold text-gray-700">${Math.round(cals)} kcal</span>
                        <button onclick="app.addProductToLog('${safeData}')" 
                                class="bg-emerald-50 text-emerald-700 hover:bg-emerald-600 hover:text-white px-3 py-1.5 rounded-lg text-sm font-semibold transition flex items-center gap-1">
                            <i class="fa-solid fa-plus"></i> Add
                        </button>
                    </div>
                </div>
            </div>`;
        }).join('');
    }

    // --- Food Log ---
    updateFoodLogUI() {
        const log = StorageManager.getLog();

        // Totals
        const totals = StorageManager.getTodayTotals();
        const setText = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.innerText = val;
        };
        setText('total-protein', `${totals.protein}g`);
        setText('total-carbs', `${totals.carbs}g`);
        setText('total-fat', `${totals.fat}g`);
        setText('total-calories', `${totals.calories} kcal`);

        if(this.loggedItemsList) {
            this.loggedItemsList.innerHTML = log.length ? log.map(item => `
                <div class="flex justify-between items-center p-4 bg-white border border-gray-100 rounded-xl mb-2 shadow-sm animate-fadeIn">
                    <div class="flex items-center gap-3">
                        <div class="w-10 h-10 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center">
                            <i class="fa-solid fa-bowl-food"></i>
                        </div>
                        <div>
                            <p class="font-bold text-gray-900">${item.name}</p>
                            <p class="text-xs text-gray-500">P:${item.protein}g • C:${item.carbs}g • F:${item.fat}g</p>
                        </div>
                    </div>
                    <span class="text-emerald-600 font-bold bg-emerald-50 px-3 py-1 rounded-lg">${item.calories} kcal</span>
                </div>
            `).join('') : '<div class="text-center py-8 text-gray-400">No meals logged yet</div>';
        }
    }
}

// ==========================================
// 4. App Controller
// ==========================================
class App {
    constructor() {
        this.api = new APIHandler();
        this.ui = new UI();
        this.layout = 'grid';
        this.activeCuisine = '';
        this.activeMealType = '';
        this.init();
    }

    async init() {
        this.initEvents();
        
        // Load initial data
        const [cats, areas] = await Promise.all([
            this.api.getCategories(),
            this.api.getAreas()
        ]);
        this.ui.displayMealTypes(cats);
        this.ui.displayCuisines(areas);
        
        this.handleRoute();

        // Remove Loader
        setTimeout(() => document.getElementById('app-loading-overlay').classList.add('opacity-0', 'pointer-events-none'), 800);
    }

    initEvents() {
        // Router
        window.addEventListener('hashchange', () => this.handleRoute());

        // Sidebar
        document.getElementById('header-menu-btn')?.addEventListener('click', () => this.toggleSidebar());
        document.getElementById('sidebar-close-btn')?.addEventListener('click', () => this.toggleSidebar());
        document.getElementById('sidebar-overlay')?.addEventListener('click', () => this.toggleSidebar());

        // Close sidebar on nav click (mobile)
        document.querySelectorAll('.nav-link').forEach((a) => {
            a.addEventListener('click', () => {
                const sidebar = document.getElementById('sidebar');
                if (sidebar && !sidebar.classList.contains('-translate-x-full')) {
                    this.toggleSidebar();
                }
            });
        });

        // Home Search
        document.getElementById('search-input')?.addEventListener('input', (e) => {
            // lightweight debounce
            clearTimeout(this._searchT);
            this._searchT = setTimeout(() => this.loadMeals(e.target.value), 250);
        });

        // Cuisine chips (delegated)
        document.getElementById('cuisines-container')?.addEventListener('click', (e) => {
            const btn = e.target.closest('.cuisine-chip');
            if (!btn) return;
            const cuisine = btn.getAttribute('data-cuisine') || '';
            this.setActiveCuisine(cuisine);
        });

        // Meal type cards (delegated)
        document.getElementById('mealtypes-container')?.addEventListener('click', (e) => {
            const btn = e.target.closest('.mealtype-card');
            if (!btn) return;
            const mt = btn.getAttribute('data-mealtype') || '';
            this.setActiveMealType(mt);
        });

        // Layout toggle
        document.getElementById('layout-grid-btn')?.addEventListener('click', () => this.setLayout('grid'));
        document.getElementById('layout-list-btn')?.addEventListener('click', () => this.setLayout('list'));

        // Product Name Search
        document.getElementById('search-product-name-btn')?.addEventListener('click', () => {
            const val = document.getElementById('product-search-input').value;
            if(val) this.searchProducts(val, 'name');
        });

        // Barcode Search
        document.getElementById('search-barcode-btn')?.addEventListener('click', () => {
            const val = document.getElementById('barcode-search-input').value;
            if(val) this.searchProducts(val, 'barcode');
        });

        // Clear Food Log
        document.getElementById('clear-log-btn')?.addEventListener('click', async () => {
            const has = StorageManager.getLog().length > 0;
            if (!has) {
                ToastManager.show('info', 'Nothing to clear', 'Your food log is already empty.');
                return;
            }

            if (typeof Swal !== 'undefined') {
                const res = await Swal.fire({
                    title: 'Clear food log?'
                    ,text: 'This will remove all logged items from this browser.'
                    ,icon: 'warning'
                    ,showCancelButton: true
                    ,confirmButtonText: 'Yes, clear it'
                    ,cancelButtonText: 'Cancel'
                    ,confirmButtonColor: '#ef4444'
                    ,cancelButtonColor: '#94a3b8'
                    ,showClass: { popup: 'animate__animated animate__zoomIn' }
                    ,hideClass: { popup: 'animate__animated animate__fadeOut' }
                });
                if (!res.isConfirmed) return;
            }

            StorageManager.clearLog();
            ToastManager.show('success', 'Cleared', 'Your food log has been cleared.');
            this.ui.updateFoodLogUI();
        });
    }

    toggleSidebar() {
        document.getElementById('sidebar').classList.toggle('-translate-x-full');
        document.getElementById('sidebar-overlay').classList.toggle('hidden');
    }

    setLayout(layout) {
        this.layout = (layout === 'list') ? 'list' : 'grid';
        document.getElementById('layout-grid-btn')?.classList.toggle('bg-gray-100', this.layout === 'grid');
        document.getElementById('layout-list-btn')?.classList.toggle('bg-gray-100', this.layout === 'list');
        this.refreshMeals(false);
    }

    handleRoute() {
        const hash = window.location.hash.slice(1) || 'home';
        const [page, param] = hash.split('/'); 

        // Hide all
        document.querySelectorAll('section').forEach(el => el.classList.add('hidden'));

        // Show Specific
        const setTitle = (t) => {
            const el = document.getElementById('page-title');
            if (el) el.innerText = t;
        };

        if (page === 'home' || page === '') {
            document.getElementById('search-filters-section')?.classList.remove('hidden');
            document.getElementById('browse-meal-type')?.classList.remove('hidden');
            document.getElementById('all-recipes-section')?.classList.remove('hidden');
            setTitle('Meals & Recipes');
            this.loadMeals('');
        } else if (page === 'details') {
            document.getElementById('meal-details').classList.remove('hidden');
            setTitle('Recipe Details');
            this.loadDetails(param);
        } else if (page === 'scanner') {
            document.getElementById('products-section').classList.remove('hidden');
            setTitle('Product Scanner');
        } else if (page === 'foodlog') {
            document.getElementById('foodlog-section').classList.remove('hidden');
            setTitle('Food Log');
            this.ui.updateFoodLogUI();
        }

        this.ui.updateActiveLink(page);
    }

    setActiveCuisine(cuisine) {
        this.activeCuisine = cuisine || '';
        // chip styles
        document.querySelectorAll('.cuisine-chip').forEach((el) => {
            const isActive = (el.getAttribute('data-cuisine') || '') === this.activeCuisine;
            el.classList.toggle('bg-emerald-600', isActive);
            el.classList.toggle('text-white', isActive);
            el.classList.toggle('border-emerald-600', isActive);
            el.classList.toggle('bg-gray-50', !isActive);
            el.classList.toggle('text-gray-700', !isActive);
            el.classList.toggle('border-gray-200', !isActive);
        });
        this.refreshMeals(true);
    }

    setActiveMealType(mealType) {
        this.activeMealType = mealType || '';
        document.querySelectorAll('.mealtype-card').forEach((el) => {
            const isActive = (el.getAttribute('data-mealtype') || '') === this.activeMealType;
            el.classList.toggle('ring-2', isActive);
            el.classList.toggle('ring-emerald-400', isActive);
        });
        this.refreshMeals(true);
    }

    async refreshMeals(scroll = false) {
        const grid = document.getElementById('recipes-grid');
        if (grid) grid.innerHTML = '<div class="col-span-full text-center py-8"><i class="fa-solid fa-spinner fa-spin text-2xl text-emerald-500"></i></div>';

        const q = document.getElementById('search-input')?.value || '';

        let meals = [];
        if (this.activeCuisine) {
            meals = await this.api.getMealsByArea(this.activeCuisine);
        } else if (this.activeMealType) {
            meals = await this.api.getMealsByCategory(this.activeMealType);
        } else {
            meals = await this.api.getMeals(q);
        }

        // client-side search filter if the API response isn't search-aware
        const qq = String(q || '').trim().toLowerCase();
        if (qq) {
            meals = meals.filter(m => (m.strMeal || m.name || m.title || '').toLowerCase().includes(qq));
        }

        this.ui.displayMeals(meals, { layout: this.layout });
        if (scroll) document.getElementById('all-recipes-section')?.scrollIntoView({ behavior: 'smooth' });
    }

    async loadMeals(query) {
        // keep compatibility with existing callsites
        await this.refreshMeals(false);
    }

    async loadDetails(id) {
        window.scrollTo(0,0);
        const meal = await this.api.getMealDetails(id);
        if (meal) this.ui.displayMealDetails(meal);
    }

    async searchProducts(query, type) {
        document.getElementById('products-grid').innerHTML = '<div class="col-span-full text-center py-8"><i class="fa-solid fa-spinner fa-spin text-2xl text-emerald-500"></i></div>';
        
        let products = [];
        if (type === 'name') products = await this.api.searchProductsByName(query);
        if (type === 'barcode') products = await this.api.searchProductByBarcode(query);
        
        this.ui.displayProducts(products);
    }

    async loadProductCategory(category) {
        document.getElementById('products-grid').innerHTML = '<div class="col-span-full text-center py-8"><i class="fa-solid fa-spinner fa-spin text-2xl text-emerald-500"></i></div>';
        const products = await this.api.searchProductsByCategory(category);
        this.ui.displayProducts(products);
    }

    addProductToLog(dataString) {
        const data = JSON.parse(decodeURIComponent(dataString));
        StorageManager.addMeal(data);
    }
}

// Init
let app;
document.addEventListener('DOMContentLoaded', () => {
    app = new App();
    window.app = app;
});