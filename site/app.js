// Bloodborne broadsheet site interactions: accessible tabs, copy buttons, and ember canvas.

function animateBars(container) {
	const fills = container.querySelectorAll(".bb-bar-fill[data-width]");
	for (const fill of fills) {
		const target = fill.getAttribute("data-width") || "0%";
		fill.style.width = "0%";
		requestAnimationFrame(() => {
			requestAnimationFrame(() => {
				fill.style.width = target;
			});
		});
	}
}

function initTabs(group) {
	const tabs = Array.from(group.querySelectorAll('[role="tab"]'));
	const panels = tabs
		.map((tab) => document.getElementById(tab.getAttribute("aria-controls") || ""))
		.filter(Boolean);

	function activate(index, focusTab) {
		for (let i = 0; i < tabs.length; i++) {
			const selected = i === index;
			tabs[i].setAttribute("aria-selected", selected ? "true" : "false");
			tabs[i].setAttribute("tabindex", selected ? "0" : "-1");
			if (panels[i]) {
				panels[i].hidden = !selected;
				if (selected) animateBars(panels[i]);
			}
		}
		if (focusTab && tabs[index]) tabs[index].focus();
	}

	for (let i = 0; i < tabs.length; i++) {
		tabs[i].addEventListener("click", () => activate(i, false));
		tabs[i].addEventListener("keydown", (event) => {
			let next = i;
			if (event.key === "ArrowRight") next = (i + 1) % tabs.length;
			else if (event.key === "ArrowLeft") next = (i - 1 + tabs.length) % tabs.length;
			else if (event.key === "Home") next = 0;
			else if (event.key === "End") next = tabs.length - 1;
			else return;
			event.preventDefault();
			activate(next, true);
		});
	}
}

function initCopyButtons() {
	const buttons = document.querySelectorAll(".bb-copy[data-copy]");
	for (const button of buttons) {
		const original = button.textContent || "copy";
		let timer = 0;
		button.addEventListener("click", async () => {
			const text = button.getAttribute("data-copy") || "";
			try {
				await navigator.clipboard.writeText(text);
				button.textContent = "copied";
				button.setAttribute("data-copied", "true");
			} catch {
				button.textContent = "select";
			}
			clearTimeout(timer);
			timer = window.setTimeout(() => {
				button.textContent = original;
				button.removeAttribute("data-copied");
			}, 1600);
		});
	}
}

function initEmbers() {
	if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
	const canvas = document.querySelector(".ember-canvas");
	if (!(canvas instanceof HTMLCanvasElement)) return;
	const ctx = canvas.getContext("2d");
	if (!ctx) return;

	let width = 0;
	let height = 0;
	let raf = 0;

	const embers = Array.from({ length: 24 }, (_, idx) => ({
		x: Math.random(),
		y: Math.random(),
		r: 0.9 + Math.random() * 1.9,
		vx: (Math.random() - 0.5) * 0.012,
		vy: -(0.018 + Math.random() * 0.03),
		alpha: 0.2 + Math.random() * 0.55,
		phase: idx * 0.7,
		crimson: idx % 3 !== 0,
	}));

	function resize() {
		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const rect = canvas.getBoundingClientRect();
		width = Math.max(1, rect.width);
		height = Math.max(1, rect.height);
		canvas.width = Math.round(width * dpr);
		canvas.height = Math.round(height * dpr);
		ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	}

	let last = performance.now();
	function frame(now) {
		if (document.hidden) {
			raf = 0;
			return;
		}
		const dt = Math.min(0.05, (now - last) / 1000);
		last = now;
		ctx.clearRect(0, 0, width, height);

		for (const e of embers) {
			e.phase += dt * 1.4;
			e.x += (e.vx + Math.sin(e.phase) * 0.008) * dt;
			e.y += e.vy * dt;
			if (e.y < -0.05) {
				e.y = 1.05;
				e.x = 0.15 + Math.random() * 0.7;
			}
			if (e.x < -0.05) e.x = 1.05;
			if (e.x > 1.05) e.x = -0.05;

			const px = e.x * width;
			const py = e.y * height;
			const fade = Math.min(1, Math.min(e.y + 0.05, 1.05 - e.y) * 3);
			const a = e.alpha * fade;
			ctx.fillStyle = e.crimson ? `rgba(239, 35, 60, ${a.toFixed(3)})` : `rgba(200, 155, 84, ${a.toFixed(3)})`;
			ctx.beginPath();
			ctx.arc(px, py, e.r, 0, Math.PI * 2);
			ctx.fill();
		}

		raf = requestAnimationFrame(frame);
	}

	resize();
	window.addEventListener("resize", resize);
	document.addEventListener("visibilitychange", () => {
		if (!document.hidden && !raf) {
			last = performance.now();
			raf = requestAnimationFrame(frame);
		}
	});
	raf = requestAnimationFrame(frame);
}

for (const group of document.querySelectorAll("[data-tabs]")) {
	initTabs(group);
}
initCopyButtons();
initEmbers();
