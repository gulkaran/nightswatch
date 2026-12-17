interface Window {
  connect: (address: string | { mode: "local" }) => Promise<string | undefined>;
}
const form = document.querySelector("form");
const message = document.querySelector("[role=alert]");
if (form && message) {
  if (location.hash === "#error")
    message.textContent = "Could not reach the server. Check the address and try again.";
  document.querySelector("#local")?.addEventListener("click", async () => {
    message.textContent = (await window.connect({ mode: "local" })) ?? "";
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const address = new FormData(form).get("address");
    if (typeof address === "string") message.textContent = (await window.connect(address)) ?? "";
  });
}
