import Link from "next/link"
import {
  ArrowDownRight,
  ArrowRight,
  Boxes,
  Check,
  ChevronRight,
  CircleCheck,
  Cpu,
  FileText,
  GitBranch,
  Layers,
  Network,
  ScanSearch,
  ShieldCheck,
  Waypoints,
} from "lucide-react"
import { Navigation } from "@/components/navigation"

const VALUE_PILLARS = [
  [
    "Automação Brownfield",
    "Extraia significado de tags legadas de CLPs Siemens, Rockwell e Schneider sem parar a linha de produção.",
  ],
  [
    "Engenharia de Ativos",
    "Transforme datasheets técnicos em especificações padronizadas ECLASS 14.0 e pacotes AAS v3.0 prontos para uso.",
  ],
  [
    "Interoperabilidade Industrial",
    "Entregue dados confiáveis e auditáveis para APIs corporativas, fluxos Node-RED Edge e data spaces.",
  ],
]

const SOLUTION_STEPS = [
  {
    index: "01",
    title: "Conectar",
    text: "Receba tags de CLP, sinais IoT, payloads REST ou datasheets em PDF sem reestruturar a planta.",
  },
  {
    index: "02",
    title: "Contextualizar",
    text: "Recuperação semântica em catálogo ECLASS 14.0 com evidência técnica e unidade compatível.",
  },
  {
    index: "03",
    title: "Validar",
    text: "Controle automático de confiança com encaminhamento rastreável para revisão humana quando necessário.",
  },
  {
    index: "04",
    title: "Publicar",
    text: "Saída padronizada em Asset Administration Shell (AAS v3.0 / AASX), JSON e integração Node-RED.",
  },
]

const DELIVERABLES = [
  {
    icon: Cpu,
    title: "Camada Semântica Pronta",
    description:
      "Motor completo para interpretar variáveis industriais opacas e padronizar propriedades com vocabulário internacional.",
  },
  {
    icon: Boxes,
    title: "Ativos Digitais AAS v3.0",
    description:
      "Geração estruturada de submodelos e pacotes AASX prontos para ecossistemas Indústria 4.0 e Manufacturing-X.",
  },
  {
    icon: Layers,
    title: "Integração Edge & Cloud",
    description:
      "Arquitetura desenhada para operar junto ao chão de fábrica via Node-RED com governança de consumo e rastreabilidade.",
  },
]

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#0c151b] text-[#eef4f2]">
      <Navigation />

      <main>
        {/* Hero: Apresentação exclusiva da solução pronta */}
        <section className="border-b border-white/10">
          <div className="mx-auto grid max-w-7xl gap-16 px-5 pb-24 pt-20 lg:grid-cols-[0.95fr_1.05fr] lg:items-center lg:px-8 lg:pb-32 lg:pt-28">
            <div>
              <p className="mb-8 flex items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6fe4d4]">
                <span className="h-px w-8 bg-[#6fe4d4]" />
                Solução Industrial Pronta
              </p>
              <h1 className="max-w-2xl text-5xl font-medium leading-[0.98] tracking-[-0.06em] sm:text-6xl lg:text-[5rem]">
                A camada semântica da sua operação industrial.
              </h1>
              <p className="mt-8 max-w-lg text-lg leading-8 text-[#a4b5b3]">
                O Semantic Agent converte tags de CLP, telemetria e datasheets técnicos em ativos
                digitais padronizados em ECLASS 14.0 e AAS v3.0 — prontos para integrar e escalar.
              </p>

              <div className="mt-10 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
                <Link
                  href="/login?mode=register"
                  className="group inline-flex h-12 items-center gap-3 bg-[#6fe4d4] px-6 text-sm font-semibold text-[#0c151b] transition hover:bg-[#b6fff3] whitespace-nowrap"
                >
                  Criar conta
                  <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex h-12 items-center gap-2 border border-white/20 px-6 text-sm font-medium text-[#eef4f2] transition hover:border-[#6fe4d4] hover:text-[#6fe4d4] whitespace-nowrap"
                >
                  Entrar na plataforma
                </Link>
                <Link
                  href="#fluxo"
                  className="inline-flex items-center gap-2 text-sm text-[#a4b5b3] transition hover:text-[#6fe4d4] whitespace-nowrap sm:ml-2"
                >
                  Como funciona
                  <ArrowDownRight className="h-4 w-4" />
                </Link>
              </div>

              <div className="mt-16 flex flex-wrap gap-x-7 gap-y-3 border-t border-white/10 pt-5 text-[11px] uppercase tracking-[0.16em] text-[#718481]">
                <span>ECLASS 14.0</span>
                <span>AAS v3.0 / AASX</span>
                <span>Node-RED Edge</span>
                <span>CLP + IoT + PDF</span>
              </div>
            </div>

            {/* Ilustração arquitetural estática da solução pronta */}
            <div className="relative">
              <div className="border border-white/15 bg-[#101e25] p-5 shadow-2xl shadow-black/30 sm:p-6">
                <div className="flex items-center justify-between border-b border-white/10 pb-4">
                  <div className="flex items-center gap-3">
                    <Waypoints className="h-4 w-4 text-[#6fe4d4]" />
                    <span className="text-xs font-medium text-white">
                      Transformação Semântica Industrial
                    </span>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#718481]">
                    ECLASS 14.0 · AAS v3.0
                  </span>
                </div>

                <div className="grid gap-0 py-6 sm:grid-cols-[1fr_44px_1.2fr] sm:items-center">
                  <div className="border border-white/10 bg-[#0c151b] p-4">
                    <p className="text-[10px] uppercase tracking-[0.16em] text-[#718481]">
                      Sinal de Origem
                    </p>
                    <p className="mt-4 font-mono text-lg text-white">DB1.DBD4</p>
                    <p className="mt-1.5 text-xs text-[#a4b5b3]">Motor_01 · Siemens S7</p>
                    <p className="mt-4 border-t border-white/10 pt-3 text-[11px] text-[#f0c674]">
                      Tag legada sem padrão semântico
                    </p>
                  </div>

                  <div className="flex justify-center py-4 text-[#6fe4d4] sm:py-0">
                    <ArrowRight className="h-5 w-5" />
                  </div>

                  <div className="border border-[#6fe4d4]/35 bg-[#102c30] p-4">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.16em] text-[#6fe4d4]">
                          Propriedade Padronizada
                        </p>
                        <p className="mt-4 text-lg font-medium text-white">
                          Rotational Speed
                        </p>
                      </div>
                      <CircleCheck className="h-5 w-5 shrink-0 text-[#6fe4d4]" />
                    </div>
                    <p className="mt-1.5 font-mono text-[11px] text-[#8ff1e2]">
                      0173-1#02-BAA123#001
                    </p>
                    <div className="mt-4 grid grid-cols-2 gap-3 border-t border-white/10 pt-3 text-[11px]">
                      <span className="text-[#8fa19e]">
                        Unidade <strong className="ml-1 font-mono font-normal text-white">rpm</strong>
                      </span>
                      <span className="text-[#8fa19e]">
                        Formato <strong className="ml-1 font-normal text-[#8ff1e2]">AAS v3.0</strong>
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 border-t border-white/10 pt-4 text-[11px]">
                  <div>
                    <p className="text-[#718481]">Rastreabilidade</p>
                    <p className="mt-1 text-white">Evidência ECLASS</p>
                  </div>
                  <div>
                    <p className="text-[#718481]">Governança</p>
                    <p className="mt-1 text-white">Revisão HITL</p>
                  </div>
                  <div>
                    <p className="text-[#718481]">Entrega</p>
                    <p className="mt-1 text-[#8ff1e2]">AASX · JSON · Edge</p>
                  </div>
                </div>
              </div>
              <p className="mt-3 text-[10px] uppercase tracking-[0.16em] text-[#718481]">
                Arquitetura não invasiva · o dado original do CLP permanece intacto
              </p>
            </div>
          </div>
        </section>

        {/* Banda editorial clara: O problema e a proposta de valor */}
        <section className="bg-[#edf1ef] text-[#172126]">
          <div className="mx-auto grid max-w-7xl gap-14 px-5 py-20 lg:grid-cols-[0.75fr_1.25fr] lg:px-8 lg:py-28">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#188879]">
                Por que Semantic Agent
              </p>
              <h2 className="mt-5 text-4xl font-medium leading-[1.02] tracking-[-0.05em] sm:text-5xl">
                O dado industrial já existe. Falta contexto estruturado.
              </h2>
            </div>

            <div>
              <p className="max-w-2xl text-xl leading-8 text-[#536360]">
                Entre uma variável de CLP e um ativo digital interoperável existem decisões
                técnicas demais para depender de planilhas manuais e mapeamentos isolados.
              </p>
              <div className="mt-12 border-t border-[#cbd6d2]">
                {VALUE_PILLARS.map(([label, text]) => (
                  <div
                    key={label}
                    className="grid gap-3 border-b border-[#cbd6d2] py-5 sm:grid-cols-[190px_1fr] sm:items-center"
                  >
                    <span className="text-xs font-semibold uppercase tracking-[0.14em] text-[#188879]">
                      {label}
                    </span>
                    <span className="text-sm leading-6 text-[#30413e]">{text}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Como a solução funciona */}
        <section id="fluxo" className="border-b border-white/10 bg-[#111f25]">
          <div className="mx-auto max-w-7xl px-5 py-20 lg:px-8 lg:py-28">
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6fe4d4]">
                  Como funciona
                </p>
                <h2 className="mt-5 max-w-xl text-4xl font-medium leading-[1.03] tracking-[-0.05em] sm:text-5xl">
                  Do sinal bruto ao ativo digital em quatro etapas.
                </h2>
              </div>
              <p className="max-w-sm text-sm leading-6 text-[#a4b5b3]">
                Cada decisão gera rastro técnico, preserva unidades de engenharia e respeita
                limiares de confiança antes de publicar.
              </p>
            </div>

            <div className="mt-14 grid border-l border-white/15 md:grid-cols-4 md:border-l-0 md:border-t">
              {SOLUTION_STEPS.map((step) => (
                <div
                  key={step.index}
                  className="border-b border-white/15 py-6 pl-6 md:border-b-0 md:border-r md:px-6 md:pt-7 md:first:border-l"
                >
                  <span className="font-mono text-[11px] text-[#6fe4d4]">{step.index}</span>
                  <h3 className="mt-8 text-lg font-medium text-white">{step.title}</h3>
                  <p className="mt-2 text-sm leading-6 text-[#8fa19e]">{step.text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Entregas da solução pronta */}
        <section className="border-b border-white/10 bg-[#0c151b]">
          <div className="mx-auto max-w-7xl px-5 py-20 lg:px-8 lg:py-28">
            <div className="grid gap-14 lg:grid-cols-[1.08fr_0.92fr] lg:items-center">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#6fe4d4]">
                  Construído para a realidade fabril
                </p>
                <h2 className="mt-5 max-w-2xl text-4xl font-medium leading-[1.03] tracking-[-0.05em] sm:text-5xl">
                  Seu legado continua operando enquanto ganha padronização global.
                </h2>
                <p className="mt-6 max-w-xl text-base leading-7 text-[#a4b5b3]">
                  Adote uma camada semântica pronta para produção com controle de orçamento,
                  governança humana e saída compatível com os principais padrões da Indústria 4.0.
                </p>

                <div className="mt-8 grid max-w-xl gap-3 sm:grid-cols-2">
                  {[
                    "Mapeamento Brownfield e Greenfield",
                    "Extração estruturada de datasheets PDF",
                    "Pacotes AAS v3.0 / AASX auditáveis",
                    "Integração direta com Node-RED Edge",
                  ].map((item) => (
                    <div key={item} className="flex items-center gap-3 text-sm text-[#d4e1de]">
                      <Check className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
                      <span>{item}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border border-white/10 bg-[#101e25] p-6">
                <div className="flex items-center gap-3 border-b border-white/10 pb-5">
                  <ShieldCheck className="h-5 w-5 text-[#6fe4d4]" />
                  <span className="text-sm font-medium text-white">
                    Confiabilidade em cada entrega
                  </span>
                </div>
                <div className="space-y-4 pt-5">
                  {[
                    { icon: ScanSearch, label: "Evidência semântica recuperada em catálogo ECLASS" },
                    { icon: Network, label: "Validação rigorosa de unidade e tipo de dado" },
                    { icon: GitBranch, label: "Revisão humana obrigatória para baixa confiança" },
                    { icon: FileText, label: "Artefatos exportáveis prontos para integração" },
                  ].map(({ icon: Icon, label }) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-3 border-b border-white/10 pb-4 last:border-0 last:pb-0"
                    >
                      <span className="flex items-center gap-3 text-sm text-[#d4e1de]">
                        <Icon className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
                        {label}
                      </span>
                      <CircleCheck className="h-4 w-4 shrink-0 text-[#6fe4d4]" />
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-16 grid gap-6 border-t border-white/10 pt-14 md:grid-cols-3">
              {DELIVERABLES.map(({ icon: Icon, title, description }) => (
                <div key={title} className="border border-white/10 bg-[#101e25] p-6">
                  <Icon className="h-5 w-5 text-[#6fe4d4]" />
                  <h3 className="mt-5 text-base font-medium text-white">{title}</h3>
                  <p className="mt-2 text-sm leading-6 text-[#8fa19e]">{description}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* CTA de conversão */}
        <section className="border-t border-white/10 bg-[#6fe4d4] text-[#0c151b]">
          <div className="mx-auto flex max-w-7xl flex-col justify-between gap-8 px-5 py-14 lg:flex-row lg:items-center lg:px-8">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-[#176c64]">
                Comece agora
              </p>
              <h2 className="mt-4 text-3xl font-medium tracking-[-0.04em] sm:text-4xl">
                Leve padronização semântica para a sua planta.
              </h2>
              <p className="mt-3 max-w-xl text-sm leading-6 text-[#27524f]">
                Crie sua conta corporativa ou acesse seu ambiente para configurar ativos, créditos
                e integrações industriais com total segurança.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <Link
                href="/login?mode=register"
                className="inline-flex h-12 items-center gap-3 bg-[#0c151b] px-6 text-sm font-semibold text-[#eef4f2] transition hover:bg-[#1a2c31] whitespace-nowrap"
              >
                Criar conta
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                href="/login"
                className="inline-flex h-12 items-center border border-[#0c151b]/30 px-6 text-sm font-semibold text-[#0c151b] transition hover:bg-[#0c151b]/10 whitespace-nowrap"
              >
                Entrar
              </Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/10 bg-[#0c151b] px-5 py-8 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 text-xs text-[#718481] sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3 text-[#d4e1de]">
            <span className="flex h-6 w-6 items-center justify-center bg-[#6fe4d4] text-[9px] font-bold text-[#0c151b]">
              SA
            </span>
            <span>Semantic Agent</span>
          </div>
          <span>Camada semântica industrial para ECLASS 14.0, AAS v3.0 e Node-RED.</span>
          <Link href="/portfolio" className="text-[#6fe4d4] transition hover:text-white">
            Casos de uso e integrações <ChevronRight className="ml-1 inline h-3.5 w-3.5" />
          </Link>
        </div>
      </footer>
    </div>
  )
}
