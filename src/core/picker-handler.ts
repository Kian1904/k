// src/core/picker-handler.ts — Handler pilihan model (M80i).
//
// Shell (TUI) memanggil handler ini saat user tekan Enter / Esc di picker.

export interface PickedModel {
  id: string;
  provider: string;
}

type SelectHandler = (m: PickedModel) => void;
type CancelHandler = () => void;

let _onSelect: SelectHandler | null = null;
let _onCancel: CancelHandler | null = null;

export function registerPickerHandler(
  onSelect: SelectHandler,
  onCancel: CancelHandler,
): void {
  _onSelect = onSelect;
  _onCancel = onCancel;
}

export function pickerSelect(m: PickedModel): void {
  _onSelect?.(m);
}

export function pickerCancel(): void {
  _onCancel?.();
}
