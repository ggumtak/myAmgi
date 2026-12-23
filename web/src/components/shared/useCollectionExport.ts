import { useCallback, useState } from 'react';
import { host } from '../../host';
import { useToast } from '../../ui';

/** Makes one .colpkg of every deck, record and media file, then hands it to the share sheet. */
export function useCollectionExport() {
  const { showToast } = useToast();
  const [exporting, setExporting] = useState(false);
  const exportCollection = useCallback(async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const res = await host.exportCollection({ withMedia: true });
      showToast(`전체 컬렉션을 내보냈습니다 (${res.name}).`, 'success');
      try {
        await host.platformShare({ path: res.path, name: res.name });
      } catch {
        const url = host.downloadUrl(res.path, res.name);
        window.open(url, '_blank', 'noopener');
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : '컬렉션을 내보내지 못했습니다.',
        'error'
      );
    } finally {
      setExporting(false);
    }
  }, [exporting, showToast]);
  return { exporting, exportCollection };
}
