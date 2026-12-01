import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { calculateItemClaim, calculateTotalClaimAmount, type ChargeType } from '../../shared/claimAmounts.ts';
import { ClaimChargeOptions } from './ClaimOptions';
import ItemClaimForm, { type ItemRow } from './ItemClaimForm';
import { convertReceiptImage, mayNeedReceiptConversion } from './receiptImage';
import './ClaimForm.css';

type ClaimFormProps = {
  partnerDisplayName: string | null;
  onBackHome: () => void;
  onCreateClaimHistory: () => void;
};

const inputTabs = [
  { id: 'ai', label: 'レシート読取' },
  { id: 'manual', label: '手動入力' },
] as const;

const claimTabs = [
  { id: 'total', label: '全体請求' },
  { id: 'items', label: '個別請求' },
] as const;

const emptyExpense = { date: '', store: '', memo: '' };
const maxReceiptImageBytes = 10_000_000;

type TabGroupProps<T extends string> = {
  label: string;
  name: string;
  tabs: readonly { id: T; label: string }[];
  value: T;
  disabled: boolean;
  onChange: (value: T) => void;
};

function TabGroup<T extends string>({ label, name, tabs, value, disabled, onChange }: TabGroupProps<T>) {
  // 矢印キーやHome・Endでフォーカスと選択を移し、キーボードでもタブを切り替えられるようにする。
  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1 };
    if (!(event.key in destination)) return;
    event.preventDefault();
    const next = tabs[(destination[event.key as keyof typeof destination] + tabs.length) % tabs.length];
    document.getElementById(name + '-' + next.id + '-tab')?.focus();
    onChange(next.id);
  }

  return (
    <div className="claim-tabs__group">
      {/* 見出しを画面から外し、読み上げでは各タブグループの用途を伝える。 */}
      <div className="claim-tabs__list" role="tablist" aria-label={label}>
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={name + '-' + tab.id + '-tab'}
            aria-selected={tab.id === value}
            aria-controls={name + '-' + tab.id + '-panel'}
            tabIndex={tab.id === value ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(tab.id)}
            onKeyDown={(event) => moveTab(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// 入力文字列を1円以上の整数に変換し、空欄や小数を請求金額として扱わないようにする。
function readAmount(value: string) {
  const amount = Number(value);
  return /^\d+$/.test(value.trim()) && Number.isSafeInteger(amount) && amount > 0 ? amount : null;
}

function blankItem(id: number): ItemRow {
  return { id, name: '', amount: '', chargeType: 'full', taxRate: 0 };
}

export default function ClaimForm({ partnerDisplayName, onBackHome, onCreateClaimHistory }: ClaimFormProps) {
  // 支出情報と各タブの下書きを保持し、切り替えても続きから入力できるようにする。
  const [inputMode, setInputMode] = useState<'manual' | 'ai'>('manual');
  const [claimMode, setClaimMode] = useState<'total' | 'items'>('items');
  const [expense, setExpense] = useState(emptyExpense);
  const [rows, setRows] = useState([blankItem(1)]);
  const [amountInput, setAmountInput] = useState('');
  const [chargeType, setChargeType] = useState<ChargeType>('full');
  const [message, setMessage] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  // 選んだ画像を保持し、請求の登録時に入力内容と一緒に送れるようにする。
  const [receiptFile, setReceiptFile] = useState<File | null>(null);
  // 読み取りの進み具合を保持し、画像の下に現在の状態を表示する。
  const [receiptReadStatus, setReceiptReadStatus] =
    useState<'idle' | 'converting' | 'conversionError' | 'tooLarge' | 'reading' | 'done' | 'error'>('idle');

  const receiptReadLabels = {
    idle: '',
    converting: '画像をJPEGに変換中',
    conversionError: '画像の変換失敗（JPEG画像への変更または手動入力）',
    tooLarge: '画像サイズの上限超過（最大10 MB）',
    reading: '読取中',
    done: '読取完了',
    error: '読取り失敗',
  };

  // 変換中は画像の確定を待ち、AIの場合は読取結果の確認後に登録できるようにする。
  const isConvertingReceipt = receiptReadStatus === 'converting';
  const canRegister = !isConvertingReceipt && (inputMode === 'manual' || receiptReadStatus === 'done');

  // 行の追加や読取結果の反映で共通のIDを発行し、入力欄やフォーカスの対象を行単位で識別する。
  const nextItemId = useRef(2);
  // 画面が再描画される前の連続操作も防げるよう、送信の開始を即座に記録する。
  const submitting = useRef(false);
  const attempt = useRef<{ payload: string; id: string } | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const receiptInput = useRef<HTMLInputElement>(null);
  const receiptRequest = useRef<AbortController | null>(null);

  // 画面から離れたら処理を打ち切り、変換後に不要なAI読取を始めないようにする。
  useEffect(() => () => receiptRequest.current?.abort(), []);

  // 空行を除き、値のある行と有効な明細を分けて、不完全な明細を送信前に検出できるようにする。
  const enteredRows = rows.filter((row) => row.name.trim() || row.amount.trim());
  const items = enteredRows.flatMap((row) => {
    const amount = readAmount(row.amount);
    return row.name.trim() && amount !== null
      ? [{ name: row.name.trim(), amount, chargeType: row.chargeType, taxRate: row.taxRate }]
      : [];
  });
  // APIと同じ商品別の計算を使い、税や折半の丸めを反映した請求額を登録前に表示する。
  const itemAmounts = calculateItemClaim(items);
  const expenseAmount = readAmount(amountInput);
  const totalAmount = expenseAmount === null ? 0 : calculateTotalClaimAmount(expenseAmount,chargeType);
  const claimAmount = claimMode === 'items' ? itemAmounts?.claimAmount : totalAmount;
  const formattedAmount = claimAmount === undefined ? '—' : claimAmount.toLocaleString('ja-JP') + '円';

  // 選んだ画像を読取APIに送り、全体請求と商品別請求の下書きに読み取った値を反映する。
  async function readReceipt(file: File, signal: AbortSignal) {
    setReceiptReadStatus('reading');
    const formData = new FormData();
    formData.append('receipt', file);

    try {
      const response = await fetch('/api/receipts/read', {
        method: 'POST',
        body: formData,
        signal,
      });
      if (signal.aborted) return;

      if (!response.ok) {
        setReceiptReadStatus('error');
        return;
      } else {
        const result = await response.json();
        if (signal.aborted) return;

        // 読み取った商品を手動入力と同じ行の形にそろえ、金額や請求方法をフォームで編集できるようにする。
        const receiptItems: { name: string; amount: number }[] = result.items;
        const receiptRows = receiptItems.map((item) => {
          const id = nextItemId.current++;

          return {
            ...blankItem(id),
            name: item.name,
            amount: String(item.amount),
          };
        });

        setRows(receiptRows);

        // 読み取れない項目を空欄にして、利用者がフォームで補えるようにする。
        setAmountInput(result.totalAmount === null ? '' : String(result.totalAmount));
        setExpense((previousExpense) => ({
          ...previousExpense,
          date: result.purchaseDate === null ? '' : result.purchaseDate,
          store: result.storeName === null ? '' : result.storeName,
        }));

        setReceiptReadStatus('done');
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      setReceiptReadStatus('error');
    }
  }

  // 選択した画像を送信用に整え、読取と登録の両方で同じ画像を使えるようにする。
  async function prepareReceipt(input: HTMLInputElement) {
    receiptRequest.current?.abort();
    setReceiptFile(null);
    setReceiptReadStatus('idle');
    setMessage('');

    const selectedFile = input.files?.[0];
    if (!selectedFile) return;

    if (selectedFile.size > maxReceiptImageBytes) {
      input.value = '';
      setReceiptReadStatus('tooLarge');
      return;
    }

    const prompt = inputMode === 'manual' ? 'この写真を登録' : 'この写真を読み取る';
    if (!window.confirm(prompt)) {
      input.value = '';
      return;
    }

    const controller = new AbortController();
    receiptRequest.current = controller;
    let file = selectedFile;
    if (mayNeedReceiptConversion(selectedFile)) {
      setReceiptReadStatus('converting');
      try {
        file = await convertReceiptImage(selectedFile);
      } catch {
        if (controller.signal.aborted) return;
        input.value = '';
        setReceiptReadStatus('conversionError');
        return;
      }
      if (controller.signal.aborted) return;
    }

    // JPEGの容量が元画像より大きくなる場合も、送信前にAPIの上限を確認する。
    if (file.size > maxReceiptImageBytes) {
      input.value = '';
      setReceiptReadStatus('tooLarge');
      return;
    }

    setReceiptFile(file);
    if (inputMode === 'ai') {
      await readReceipt(file, controller.signal);
    } else {
      setReceiptReadStatus('idle');
    }
  }

  // 登録後に下書き・添付画像・再送用IDを消し、次の請求に前回の入力が残らないようにする。
  function resetForm() {
    receiptRequest.current?.abort();
    setExpense(emptyExpense);
    setRows([blankItem(1)]);
    setAmountInput('');
    setChargeType('full');
    setMessage('');
    setReceiptFile(null);
    setReceiptReadStatus('idle');
    attempt.current = null;
    if (receiptInput.current) receiptInput.current.value = '';
  }

  async function registerClaim(event: FormEvent<HTMLFormElement>) {
    // フォームによる画面遷移を止め、送信中や登録できない状態での重複送信を防ぐ。
    event.preventDefault();
    if (submitting.current || !canRegister) return;
    setMessage('');

    if (claimMode === 'items' && (!items.length || items.length !== enteredRows.length)) {
      setMessage('商品名と1円以上の整数金額が必要');
      return;
    }
    if (claimMode === 'total' && expenseAmount === null) {
      setMessage('合計金額に1円以上の整数が必要');
      return;
    }
    if (claimAmount === undefined) {
      setMessage('合計金額が入力可能な範囲を超過');
      return;
    }
    if (!window.confirm('相手への請求額　' + formattedAmount + '\nこの内容で登録しますか？')) return;

    // 請求方式に応じて明細か合計金額を渡し、APIが該当する方法で請求額を計算できるようにする。
    const payload = {
      claimType: claimMode,
      storeName: expense.store,
      expenseDate: expense.date,
      expenseMemo: expense.memo,
      ...(claimMode === 'items' ? { items } : { expenseAmount, chargeType }),
    };
    const payloadKey = JSON.stringify(payload);
    // 同じ内容を通信エラー後に再送しても、同一の登録として扱えるようにする。
    if (attempt.current?.payload !== payloadKey) {
      const random = crypto.getRandomValues(new Uint8Array(16));
      const id = Array.from(random, (byte) => byte.toString(16).padStart(2, '0')).join('');
      attempt.current = { payload: payloadKey, id };
    }

    // 請求情報をJSON文字列にし、添付画像があれば同じFormDataに入れて一度に送る。
    const formData = new FormData();
    if (receiptFile) {
      formData.append('receipt', receiptFile);
    }
    formData.append('claim', JSON.stringify({ ...payload, requestId: attempt.current.id }));

    submitting.current = true;
    setIsSubmitting(true);
    try {
      const response = await fetch('/api/claims', {
        method: 'POST',
        body: formData,
      });
      if (response.status === 201) {
        // 登録済みの下書きを空にしてから、次の操作を選べるようにする。
        resetForm();
        dialogRef.current?.showModal();
      } else {
        const result = await response.json().catch(() => null);
        setMessage(typeof result?.message === 'string' ? result.message : '請求の登録失敗');
      }
    } catch {
      setMessage('通信エラー（登録状況は請求履歴で確認）');
    } finally {
      submitting.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <section className="claim-page" aria-labelledby="claim-title">
      <h1 id="claim-title">{partnerDisplayName ? partnerDisplayName + 'への請求' : '登録フォーム'}</h1>

      <div className="claim-tabs">
        <TabGroup
          label="入力方法"
          name="input"
          tabs={inputTabs}
          value={inputMode}
          disabled={isSubmitting || isConvertingReceipt}
          onChange={(value) => {
            setInputMode(value);
            setMessage('');
          }}
        />
        <TabGroup
          label="請求方式"
          name="claim"
          tabs={claimTabs}
          value={claimMode}
          disabled={isSubmitting}
          onChange={(value) => {
            setClaimMode(value);
            setMessage('');
          }}
        />
      </div>

      <div
        id="input-manual-panel"
        role="tabpanel"
        aria-labelledby="input-manual-tab"
        hidden={inputMode !== 'manual'}
      />
      <div className="panel claim-panel receipt-source">
        <label className="field">
          <span>
            レシート画像
            <span className="claim-receipt-note-info">※手動入力の際は任意</span>
          </span>
          <input
            ref={receiptInput}
            type="file"
            accept="image/*,.heic,.heif"
            disabled={isSubmitting || isConvertingReceipt}
            onChange={(event) => {
              void prepareReceipt(event.currentTarget);
            }}
          />
        </label>
        <div
          role="tabpanel"
          id="input-ai-panel"
          aria-labelledby="input-ai-tab"
          hidden={inputMode !== 'ai'}
        />
        {/* 画像の処理状況を入力欄の下に示し、手動入力でも変換の失敗に気づけるようにする。 */}
        <p className="claim-receipt-note" data-status={receiptReadStatus} role="status">
          {(inputMode === 'ai' || isConvertingReceipt ||
            receiptReadStatus === 'conversionError' || receiptReadStatus === 'tooLarge') &&
            receiptReadLabels[receiptReadStatus]}
        </p>
      </div>

      <form onSubmit={registerClaim}>
        <fieldset className="claim-draft" disabled={isSubmitting}>
          <section className="panel claim-panel" aria-labelledby="expense-title">
            <div className="claim-panel__heading">
              <h2 id="expense-title">支出情報</h2>
            </div>
            <div className="claim-expense">
              <label className="field">
                支出日
                <input
                  type="date"
                  value={expense.date}
                  required
                  onChange={(event) => setExpense({ ...expense, date: event.currentTarget.value })}
                />
              </label>
              <label className="field">
                店舗名（任意）
                <input
                  value={expense.store}
                  placeholder="例：セブンイレブン"
                  onChange={(event) => setExpense({ ...expense, store: event.currentTarget.value })}
                />
              </label>
              <label className="field claim-expense__memo">
                メモ（任意）
                <input
                  value={expense.memo}
                  placeholder="例：食費"
                  onChange={(event) => setExpense({ ...expense, memo: event.currentTarget.value })}
                />
              </label>
            </div>
          </section>

          <div
            id="claim-items-panel"
            role="tabpanel"
            aria-labelledby="claim-items-tab"
            hidden={claimMode !== 'items'}
          >
            <ItemClaimForm
              rows={rows}
              onChange={(nextRows) => {
                // 最後の行を削除した場合も、すぐに再入力できるよう空欄を残す。
                setRows(nextRows.length ? nextRows : [blankItem(nextItemId.current++)]);
              }}
              onAdd={() => {
                const id = nextItemId.current++;
                setRows((current) => [...current, blankItem(id)]);
                return id;
              }}
            />
          </div>
          <div
            id="claim-total-panel"
            className="panel claim-panel"
            role="tabpanel"
            aria-labelledby="claim-total-tab"
            hidden={claimMode !== 'total'}
          >
            <div className="claim-panel__heading">
              <h2>全体請求の入力</h2>
            </div>
            <div className="claim-total-fields">
              <label className="field">
                合計金額（円）
                <input
                  inputMode="numeric"
                  placeholder="0"
                  value={amountInput}
                  onChange={(event) => setAmountInput(event.currentTarget.value)}
                />
              </label>
              <ClaimChargeOptions value={chargeType} onChange={setChargeType} />
            </div>
          </div>

          <p className="form-message" role="status">{message}</p>
          <div className="panel claim-panel claim-summary">
            <div>
              <span className="claim-summary__label">請求額合計</span>
              <output aria-label="請求額合計" aria-live="polite">{formattedAmount}</output>
            </div>
            <button className="button-primary" type="submit" disabled={!canRegister}>
              {isSubmitting ? '登録中' : '登録'}
            </button>
          </div>
        </fieldset>
      </form>

      <dialog
        className="claim-complete-dialog"
        ref={dialogRef}
        aria-labelledby="claim-complete-title"
      >
        <h2 id="claim-complete-title">登録完了</h2>
        <div className="button-row">
          <button type="button" onClick={() => dialogRef.current?.close()}>続けて入力</button>
          <button type="button" onClick={onBackHome}>ホームへ</button>
          <button type="button" onClick={onCreateClaimHistory}>履歴へ</button>
        </div>
      </dialog>
    </section>
  );
}
