"use client"

import { useCallback, useEffect, useState } from "react"
import { Boxes, Download, Eye, Loader2, RefreshCw, X } from "lucide-react"
import type { AssetPackageRecord } from "@/lib/firebase/admin"

export function AssetsRepositoryPanel({ onCountChange }: { onCountChange?: (total: number) => void }) {
  const [assets, setAssets] = useState<AssetPackageRecord[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [previewAsset, setPreviewAsset] = useState<AssetPackageRecord | null>(null)

  const loadAssets = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/assets", { cache: "no-store" })
      if (!res.ok) {
        const data = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(data.error || "Não foi possível carregar o repositório AAS.")
      }
      const data = (await res.json()) as { assets?: AssetPackageRecord[] }
      const list = data.assets ?? []
      setAssets(list)
      onCountChange?.(list.length)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erro ao carregar ativos.")
    } finally {
      setLoading(false)
    }
  }, [onCountChange])

  useEffect(() => {
    void loadAssets()
  }, [loadAssets])

  function handleDownloadJson(asset: AssetPackageRecord) {
    const blob = new Blob([JSON.stringify(asset.aasJson, null, 2)], {
      type: "application/json",
    })
    const url = URL.createObjectURL(blob)
    const link = document.createElement("a")
    link.href = url
    link.download = `${asset.assetIdShort || asset.assetId}.aas.json`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 border-b border-white/10 pb-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-medium tracking-[-0.02em] text-white">
            Repositório de Ativos AAS v3.0 / AASX
          </h2>
          <p className="mt-1 text-sm text-[#8fa19e]">
            Pacotes Asset Administration Shell gerados pelo Agente Semântico e prontos para integração industrial.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadAssets()}
          disabled={loading}
          className="inline-flex h-9 items-center gap-1.5 border border-white/15 bg-[#0c151b] px-3 text-xs text-[#d4e1de] transition hover:border-white/30 hover:text-white self-start sm:self-auto"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          Atualizar
        </button>
      </div>

      {error && (
        <div className="border border-red-500/40 bg-red-500/10 p-3.5 text-sm text-red-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center border border-white/10 bg-[#101e25] py-16 text-sm text-[#8fa19e]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#6fe4d4]" />
          Carregando pacotes AAS...
        </div>
      ) : assets.length === 0 ? (
        <div className="border border-white/10 bg-[#101e25] p-10 text-center">
          <Boxes className="mx-auto h-8 w-8 text-[#6fe4d4]" />
          <h3 className="mt-4 text-base font-medium text-white">
            Nenhum pacote AAS gerado ainda
          </h3>
          <p className="mt-2 text-sm text-[#8fa19e]">
            Execute um mapeamento ou extraia um datasheet no Agente Semântico para exportar e arquivar seu primeiro pacote AAS v3.0.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto border border-white/10 bg-[#101e25]">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-white/10 bg-[#0c151b] text-[11px] uppercase tracking-[0.14em] text-[#718481]">
                <th className="px-4 py-3 font-medium">Ativo (idShort)</th>
                <th className="px-4 py-3 font-medium">Global Asset ID</th>
                <th className="px-4 py-3 font-medium text-right">Propriedades</th>
                <th className="px-4 py-3 font-medium">Criado em</th>
                <th className="px-4 py-3 font-medium text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {assets.map((asset) => (
                <tr key={asset.id} className="hover:bg-white/[0.02]">
                  <td className="px-4 py-3.5">
                    <p className="font-medium text-white">{asset.assetIdShort}</p>
                    <p className="font-mono text-xs text-[#718481]">{asset.assetId}</p>
                  </td>
                  <td className="px-4 py-3.5 font-mono text-xs text-[#9fb1ae]">
                    {asset.globalAssetId}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono tabular-nums text-[#6fe4d4]">
                    {asset.mappingsCount}
                  </td>
                  <td className="px-4 py-3.5 text-xs text-[#9fb1ae] whitespace-nowrap">
                    {new Date(asset.createdAt).toLocaleString("pt-BR")}
                  </td>
                  <td className="px-4 py-3.5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setPreviewAsset(asset)}
                        className="inline-flex h-8 items-center gap-1.5 border border-white/15 px-2.5 text-xs text-[#d4e1de] transition hover:border-[#6fe4d4] hover:text-white"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Inspecionar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDownloadJson(asset)}
                        className="inline-flex h-8 items-center gap-1.5 bg-[#6fe4d4] px-2.5 text-xs font-semibold text-[#0c151b] transition hover:bg-[#b6fff3]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        JSON
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {previewAsset && (
        <div className="border border-[#6fe4d4]/40 bg-[#0c151b] p-5">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <div>
              <p className="text-sm font-medium text-white">
                Estrutura AAS v3.0 — {previewAsset.assetIdShort}
              </p>
              <p className="font-mono text-xs text-[#6fe4d4]">{previewAsset.globalAssetId}</p>
            </div>
            <button
              type="button"
              onClick={() => setPreviewAsset(null)}
              className="flex h-8 w-8 items-center justify-center border border-white/15 text-[#8fa19e] hover:text-white"
              aria-label="Fechar pré-visualização"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <pre className="mt-4 max-h-96 overflow-auto bg-[#070d11] p-4 font-mono text-xs leading-5 text-[#c7d9d6]">
            {JSON.stringify(previewAsset.aasJson, null, 2)}
          </pre>
        </div>
      )}
    </div>
  )
}
