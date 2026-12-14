// Puts the code after the "#" into the form. It is never sent in an address, so it stays out of logs.

const form = document.querySelector("form");
const field = form.elements.namedItem("code");
const button = form.querySelector("button");
const missing = document.querySelector("[role=alert]");

function fill() {
  field.value = location.hash.slice(1);
  button.disabled = field.value === "";
  missing.hidden = field.value !== "";
}

// Another link opened in the same tab changes only the part after the "#".
window.addEventListener("hashchange", fill);
fill();
