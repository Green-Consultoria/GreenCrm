/* Tema escolhido (ou o do sistema), aplicado antes da primeira pintura para a página não piscar.
   Fica num arquivo próprio porque a política de segurança da API não aceita script dentro da página. */
/* global localStorage, matchMedia, document */
(function () {
  var theme;
  try { theme = localStorage.getItem("green-theme"); } catch { /* sem armazenamento: segue o sistema */ }
  if (theme !== "dark" && theme !== "light") theme = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.dataset.theme = theme;
  document.documentElement.dataset.bsTheme = theme;
})();
