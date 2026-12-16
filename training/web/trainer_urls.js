const codespacesPortPattern = /^(.*)-(\d+)\.app\.github\.dev$/;

export function defaultTrainerUrl(location = globalThis.location) {
	const codespace = location.hostname.match(codespacesPortPattern);
	if (null != codespace) {
		return `wss://${codespace[1]}-8765.app.github.dev`;
	}
	return "ws://127.0.0.1:8765";
}

export function dashboardSocketUrl(location = globalThis.location) {
	const url = new URL(location.href);
	const explicit = url.searchParams.get("ws");
	if (explicit) return explicit;
	const codespace = url.hostname.match(codespacesPortPattern);
	if (null != codespace) {
		const port = Math.max(Number(codespace[2]) - 1, 1);
		return `wss://${codespace[1]}-${port}.app.github.dev`;
	}
	const protocol = "https:" === url.protocol ? "wss:" : "ws:";
	const port = url.port ? Math.max(Number(url.port) - 1, 1) : 8765;
	return `${protocol}//${url.hostname}:${port}`;
}

export function deriveDashboardUrl(serverUrl, focus = "best") {
	const trainerUrl = new URL(serverUrl);
	const protocol = "wss:" === trainerUrl.protocol ? "https:" : "http:";
	const codespace = trainerUrl.hostname.match(codespacesPortPattern);
	const dashboardUrl = null != codespace
		? new URL(`${protocol}//${codespace[1]}-${Number(codespace[2]) + 1}.app.github.dev/training/dashboard/index.html`)
		: new URL(`${protocol}//${trainerUrl.hostname}:${trainerUrl.port ? Number(trainerUrl.port) + 1 : 8766}/training/dashboard/index.html`);
	dashboardUrl.searchParams.set("ws", serverUrl);
	dashboardUrl.searchParams.set("focus", focus);
	return dashboardUrl.toString();
}
