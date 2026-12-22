const thermalReceipt = document.getElementById('thermalReceipt');
if (thermalReceipt) {
  const printSize = document.createElement('style');
  document.head.append(printSize);
  function fitReceiptPage() {
    const width = Number(thermalReceipt.dataset.paper) === 58 ? 58 : 80;
    const height = Math.ceil(thermalReceipt.getBoundingClientRect().height * 25.4 / 96) + 2;
    printSize.textContent = '@page{size:' + width + 'mm ' + height + 'mm;margin:0}';
  }
  fitReceiptPage();
  window.addEventListener('beforeprint', fitReceiptPage);
}
document.getElementById('printReceipt')?.addEventListener('click', () => window.print());
