Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT),
  fetch(request) {
    const path = new URL(request.url).pathname;
    return path === "/" || path === "/health"
      ? new Response("ok")
      : new Response("Not found", { status: 404 });
  },
});
