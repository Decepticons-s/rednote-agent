import { useState, useCallback, useEffect } from 'react';
import type { useAppStore } from '../hooks/useAppStore';

interface Props {
  store: ReturnType<typeof useAppStore>;
}

export default function SettingsPage({ store }: Props) {
  const { state, update } = store;
  const [brand, setBrand] = useState(state.brand);
  const [product, setProduct] = useState(state.product);
  const [forbiddenInput, setForbiddenInput] = useState(state.brand.forbiddenWords.join(', '));
  const [sellingInput, setSellingInput] = useState(state.product.sellingPoints.join(', '));
  const [saved, setSaved] = useState(false);
  const [saveError, setSaveError] = useState('');

  // Sync local form state when store brand/product changes (e.g., group switch)
  useEffect(() => {
    setBrand(state.brand);
    setProduct(state.product);
    setForbiddenInput(state.brand.forbiddenWords?.join(', ') ?? '');
    setSellingInput(state.product.sellingPoints?.join(', ') ?? '');
    setSaved(false);
    setSaveError('');
  }, [state.brand, state.product]);

  const handleSave = useCallback(async () => {
    const updatedBrand = {
      ...brand,
      forbiddenWords: forbiddenInput.split(/[,，]/).map(w => w.trim()).filter(Boolean),
    };
    const updatedProduct = {
      ...product,
      sellingPoints: sellingInput.split(/[,，]/).map(s => s.trim()).filter(Boolean),
    };

    update({ brand: updatedBrand, product: updatedProduct });
    setSaveError('');

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brand: updatedBrand, product: updatedProduct, groupId: state.currentGroupId }),
      });

      if (!res.ok) {
        const raw = await res.text();
        let message = '保存失败，请确认 API 服务正在运行';

        if (raw) {
          try {
            const parsed = JSON.parse(raw) as { error?: string };
            message = parsed.error ?? raw;
          } catch {
            message = raw;
          }
        }

        throw new Error(message);
      }

      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
    } catch (err) {
      setSaved(false);
      setSaveError((err as Error).message || '保存失败，请确认 API 服务正在运行');
    }
  }, [brand, product, forbiddenInput, sellingInput, update, state.currentGroupId]);

  return (
    <>
      <header className="page-header">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h1 className="page-title">设置</h1>
            <p className="page-subtitle">
              配置品牌信息和产品资料
              {state.currentGroupId && state.groups?.length > 0 && (
                <span style={{ marginLeft: 8, color: 'var(--accent)', fontSize: '0.85rem' }}>
                  · {state.groups.find(g => g.id === state.currentGroupId)?.name ?? '默认'}
                </span>
              )}
            </p>
          </div>
          <button className="btn btn-primary" onClick={handleSave}>
            {saved ? '✓ 已保存' : '保存设置 →'}
          </button>
        </div>
      </header>

      <div className="page-body fade-in">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-xl)' }}>
          {/* Brand Profile */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">品牌资料</span>
            </div>
            <div className="card-body">
              <div className="form-group">
                <label className="form-label">品牌名称</label>
                <input className="form-input" value={brand.name}
                  onChange={e => setBrand({ ...brand, name: e.target.value })}
                  placeholder="如：花西子" />
              </div>
              <div className="form-group">
                <label className="form-label">品牌定位</label>
                <input className="form-input" value={brand.positioning}
                  onChange={e => setBrand({ ...brand, positioning: e.target.value })}
                  placeholder="如：东方彩妆，以花养妆" />
              </div>
              <div className="form-group">
                <label className="form-label">语气风格</label>
                <input className="form-input" value={brand.tone}
                  onChange={e => setBrand({ ...brand, tone: e.target.value })}
                  placeholder="如：亲切友好、专业但不学究" />
              </div>
              <div className="form-group">
                <label className="form-label">品牌人设</label>
                <input className="form-input" value={brand.persona}
                  onChange={e => setBrand({ ...brand, persona: e.target.value })}
                  placeholder="如：懂成分的闺蜜" />
              </div>
              <div className="form-group">
                <label className="form-label">目标客群</label>
                <input className="form-input" value={brand.targetAudience}
                  onChange={e => setBrand({ ...brand, targetAudience: e.target.value })}
                  placeholder="如：20-30岁关注护肤的女性" />
              </div>
              <div className="form-group">
                <label className="form-label">禁用词（逗号分隔）</label>
                <input className="form-input" value={forbiddenInput}
                  onChange={e => setForbiddenInput(e.target.value)}
                  placeholder="如：最好, 第一, 治疗" />
              </div>
            </div>
          </div>

          {/* Product */}
          <div className="card">
            <div className="card-header">
              <span className="card-title">产品资料</span>
            </div>
            <div className="card-body">
              <div className="form-group">
                <label className="form-label">产品名称</label>
                <input className="form-input" value={product.name}
                  onChange={e => setProduct({ ...product, name: e.target.value })}
                  placeholder="如：玉女桃花轻蜜粉" />
              </div>
              <div className="form-group">
                <label className="form-label">产品分类</label>
                <input className="form-input" value={product.category}
                  onChange={e => setProduct({ ...product, category: e.target.value })}
                  placeholder="如：定妆蜜粉" />
              </div>
              <div className="form-group">
                <label className="form-label">核心卖点（逗号分隔）</label>
                <textarea className="form-textarea" value={sellingInput}
                  onChange={e => setSellingInput(e.target.value)}
                  placeholder={"如：桃花精华养肤, 控油持妆12h, 隐形毛孔"}
                  style={{ minHeight: 80 }} />
              </div>
              <div className="form-group">
                <label className="form-label">价格</label>
                <input className="form-input" value={product.price}
                  onChange={e => setProduct({ ...product, price: e.target.value })}
                  placeholder="如：￥169" />
              </div>
              <div className="form-group">
                <label className="form-label">适用人群</label>
                <input className="form-input" value={product.targetUsers}
                  onChange={e => setProduct({ ...product, targetUsers: e.target.value })}
                  placeholder="如：油皮、混油皮" />
              </div>
              <div className="form-group">
                <label className="form-label">使用限制/声明</label>
                <input className="form-input" value={product.restrictions ?? ''}
                  onChange={e => setProduct({ ...product, restrictions: e.target.value })}
                  placeholder="如：非特殊用途化妆品，不建议过敏肤质使用" />
              </div>
            </div>
          </div>
        </div>

        {saveError && (
          <div style={{
            marginTop: 'var(--space-md)',
            padding: 'var(--space-md)',
            background: 'rgba(196, 92, 92, 0.06)',
            border: '1px solid rgba(196, 92, 92, 0.15)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--danger)',
            fontSize: '0.85rem',
          }}>
            {saveError}
          </div>
        )}

        {/* Connection Status */}
        <div className="card" style={{ marginTop: 'var(--space-xl)' }}>
          <div className="card-header">
            <span className="card-title">连接状态</span>
          </div>
          <div className="card-body">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 'var(--space-lg)' }}>
              <div>
                <div className="form-label">bb-browser</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
                  <span className="status-dot online" />
                  <span style={{
                    color: 'var(--sage-300)',
                    fontFamily: 'var(--font-mono)',
                    fontSize: '0.82rem',
                  }}>127.0.0.1:19824</span>
                </div>
              </div>
              <div>
                <div className="form-label">LLM API</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
                  <span className="status-dot online" />
                  <span style={{
                    fontSize: '0.82rem',
                    color: 'var(--sage-300)',
                    fontFamily: 'var(--font-mono)',
                  }}>GPT-5.4 (xHigh)</span>
                </div>
              </div>
              <div>
                <div className="form-label">数据库</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-sm)' }}>
                  <span className="status-dot online" />
                  <span style={{
                    fontSize: '0.82rem',
                    color: 'var(--sage-300)',
                    fontFamily: 'var(--font-mono)',
                  }}>./data/rednote.db</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
