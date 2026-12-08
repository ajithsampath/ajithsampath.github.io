(function () {
	var root = document.documentElement;
	var btn  = document.getElementById('theme-btn');
	if (!btn) return;

	function isDark() {
		var t = root.getAttribute('data-theme');
		if (t === 'dark')  return true;
		if (t === 'light') return false;
		return window.matchMedia('(prefers-color-scheme: dark)').matches;
	}

	function updateLabel() {
		btn.setAttribute('aria-label', isDark() ? 'Switch to light mode' : 'Switch to dark mode');
	}

	btn.addEventListener('click', function () {
		var next = isDark() ? 'light' : 'dark';
		root.setAttribute('data-theme', next);
		try { localStorage.setItem('theme', next); } catch (e) {}
		updateLabel();
	});

	updateLabel();

	// Keep label in sync if the system preference changes
	try {
		window.matchMedia('(prefers-color-scheme: dark)')
			.addEventListener('change', updateLabel);
	} catch (e) {}
})();
