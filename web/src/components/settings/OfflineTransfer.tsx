import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useStudyGame } from '../../gameGate';
import { host, HostApiError, type BackupEntry, type ExportResult, type TransferPreview } from '../../host';
import { markTransferPicker, restartAfterTransfer } from '../../transferSession';
import { IconDownload, IconShield, IconUpload, SectionCard, SettingRow, SheetOrDialog } from '../../ui';
import { copy } from '../../copy/remaining';
import './offlineTransfer.css';

type Panel =
  | { kind: 'busy'; title: string }
  | { kind: 'error'; title: string; message: string }
  | { kind: 'save'; title: string; file: ExportResult }
  | { kind: 'list'; title: string; backups: BackupEntry[] }
  | { kind: 'preview' | 'confirm'; title: string; name: string; item: TransferPreview };

interface Props {
  formatDate: (ms: number) => string;
  formatSize: (bytes: number) => string;
}

export default function OfflineTransfer({ formatDate, formatSize }: Props) {
  const { suppressNextHiddenSync } = useApp();
  const game = useStudyGame();
  const settings = game ? game.settingsLabel : '설정';
  const input = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [agreed, setAgreed] = useState(false);
  const busy = useRef(false);
  const pending = useRef<string | null>(null);
  const mounted = useRef(true);

  function discardPreview() {
    const id = pending.current;
    pending.current = null;
    if (id) void host.transferCancel(id).catch(() => undefined);
  }

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      discardPreview();
    };
  }, []);

  function close() {
    if (busy.current) return;
    discardPreview();
    setPanel(null);
  }

  async function run(title: string, action: () => Promise<Panel>) {
    if (busy.current) return;
    busy.current = true;
    setPanel({ kind: 'busy', title });
    try {
      const result = await action();
      if (mounted.current) setPanel(result);
      else discardPreview();
    } catch (err) {
      discardPreview();
      setPanel({
        kind: 'error', title: '이전을 마치지 못했어요',
        message: err instanceof HostApiError
          ? err.detail === 'transfer_jlpt_invalid' ? copy.transfer_jlpt_invalid : err.message
          : '앱을 다시 열어 현재 데이터와 안전 백업을 확인해 주세요.',
      });
    } finally {
      busy.current = false;
    }
  }

  function openPicker() {
    suppressNextHiddenSync();
    markTransferPicker();
  }

  function preview(file: File | BackupEntry) {
    void run('이전 파일 확인 중…', async () => {
      // Mark this upload for the host's transfer quota even if the picker omits the extension.
      // The original display name stays local. Stream the File directly to fetch.
      const source = 'time' in file
        ? { backup: file.name }
        : { path: (await host.upload(file, 'transfer.myamgi')).path };
      const item = await host.transferPreview(source);
      pending.current = item.id;
      return { kind: 'preview', title: '이전 파일 미리보기', name: file.name, item };
    });
  }

  function replace() {
    if (panel?.kind !== 'confirm' || !agreed || pending.current !== panel.item.id) return;
    void run('안전 백업 후 교체 중…', async () => {
      await host.transferApply({ id: panel.item.id, replace: true });
      pending.current = null;
      suppressNextHiddenSync();
      restartAfterTransfer();
      return { kind: 'busy', title: '앱을 다시 여는 중…' };
    });
  }

  return (
    <>
      <SectionCard title="오프라인 이전" action={<span className="amgi-setting-pill">.myamgi · v1</span>}>
        <p className="amgi-settings-footnote">{copy.transfer_jlpt_version}</p>
        <SettingRow
          label="이전 파일 만들기"
          description={'덱과 카드 원본, 미디어, 학습 기록과 일정, FSRS, 획순 배속 등 앱 ' + settings}
          onClick={() => void run('이전 파일 만드는 중…', async () => ({
            kind: 'save', title: '이전 파일 저장', file: await host.transferExport(),
          }))}
          control={<IconUpload />}
        />
        <SettingRow
          label="이전 파일 가져오기"
          description="폴더나 USB에서 선택하고 교체 전 내용을 확인해요"
          onClick={() => { openPicker(); input.current?.click(); }}
          control={<IconDownload />}
        />
        <SettingRow
          label="이전 전 안전 백업"
          description="교체 직전 이 기기에 저장한 사본으로 되돌려요"
          onClick={() => void run('안전 백업 확인 중…', async () => ({
            kind: 'list', title: '이전 전 안전 백업', backups: (await host.transferList()).backups,
          }))}
          control={<IconShield />}
        />
      </SectionCard>
      <input
        hidden type="file" accept=".myamgi" ref={input}
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) preview(file);
        }}
      />
      <p className="amgi-settings-footnote">
        설치 파일과 로그인 정보, 기기 권한, 알림·동기화 설정, 지원하지 않는 단축키는 제외돼요.
      </p>

      <SheetOrDialog
        key={panel?.kind}
        open={!!panel}
        title={panel?.title ?? ''}
        onClose={close}
        dismissible={panel?.kind !== 'busy'}
        footer={panel && panel.kind !== 'busy' && (
          <>
            <button type="button" className="amgi-btn amgi-btn-secondary" onClick={close}>
              {panel.kind === 'confirm' || panel.kind === 'preview' ? '취소' : '닫기'}
            </button>
            {panel.kind === 'save' && (
              <a
                className="amgi-btn amgi-btn-primary" href={host.downloadUrl(panel.file.path, panel.file.name)}
                download={panel.file.name} onClick={openPicker}
              >
                파일 저장
              </a>
            )}
            {panel.kind === 'preview' && (
              <button type="button" className="amgi-btn amgi-btn-primary" onClick={() => {
                setAgreed(false);
                setPanel({ ...panel, kind: 'confirm', title: '이 기기 데이터를 교체할까요?' });
              }}>
                교체 내용 확인
              </button>
            )}
            {panel.kind === 'confirm' && (
              <button type="button" className="amgi-btn amgi-btn-danger" disabled={!agreed} onClick={replace}>
                백업 후 교체
              </button>
            )}
          </>
        )}
      >
        <div className="amgi-stack amgi-transfer">
          {panel?.kind === 'busy' && (
            <p role="status">파일이 크면 시간이 걸릴 수 있어요. 앱을 닫거나 USB를 빼지 마세요.</p>
          )}
          {panel?.kind === 'error' && <p role="alert">{panel.message}</p>}
          {panel?.kind === 'save' && (
            <>
              <strong>{panel.file.name} · {formatSize(panel.file.size)}</strong>
              <p>‘파일 저장’을 누르고 허용된 폴더나 USB를 선택하세요. 파일은 암호화되지 않으니 안전하게 보관하세요.</p>
              <p className="amgi-sheet-note">받는 기기에서 설정 → 백업 → 이전 파일 가져오기를 누르세요.</p>
            </>
          )}
          {panel?.kind === 'list' && (
            panel.backups.length === 0 ? <p>아직 교체 전 안전 백업이 없어요.</p> :
              <div className="amgi-card amgi-card-list">
                {panel.backups.map((backup) => (
                  <SettingRow
                    key={backup.name} label={formatDate(backup.time)}
                    description={`${backup.name} · ${formatSize(backup.size)}`}
                    onClick={() => preview(backup)}
                  />
                ))}
              </div>
          )}
          {panel?.kind === 'preview' && (
            <>
              <div>
                <strong>{panel.name}</strong>
                <p className="amgi-sheet-note">
                  {panel.item.format} v{panel.item.version} · {panel.item.flavor} · {formatDate(panel.item.created)}
                </p>
              </div>
              <dl>
                <dt>덱</dt><dd>{panel.item.decks.toLocaleString()}개</dd>
                <dt>노트 · 카드</dt><dd>{panel.item.notes.toLocaleString()}개 · {panel.item.cards.toLocaleString()}장</dd>
                <dt>미디어</dt><dd>{panel.item.media.toLocaleString()}개</dd>
                <dt>FSRS</dt><dd>{panel.item.fsrs ? '사용' : '사용 안 함'}</dd>
                <dt>앱 설정</dt><dd>{panel.item.settings.toLocaleString()}개</dd>
                {game && <><dt>{game.albumLabel}</dt><dd>{panel.item.hasAlbum ? '있음' : '없음'}</dd></>}
              </dl>
              <p>현재 데이터와 합치지 않고 파일에 저장된 시점으로 바꿔요. 신뢰하는 파일만 가져오세요.</p>
            </>
          )}
          {panel?.kind === 'confirm' && (
            <>
              <strong>{panel.name}</strong>
              <p>이 기기의 덱과 카드, 미디어, 학습 기록과 일정, 이전 대상 {settings}을 교체해요.</p>
              <p>같은 파일을 다시 써도 카드가 늘지 않아요. 단, 이후에 편집하거나 공부한 내용도 파일 시점으로 돌아가요.</p>
              <p className="amgi-sheet-note">먼저 이 기기에 안전 백업을 남겨요. AnkiWeb 전체 동기화 시 덮어쓸 방향을 확인하세요.</p>
              <label className="amgi-transfer-consent">
                <input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
                이 기기의 데이터 교체에 동의합니다
              </label>
            </>
          )}
        </div>
      </SheetOrDialog>
    </>
  );
}
