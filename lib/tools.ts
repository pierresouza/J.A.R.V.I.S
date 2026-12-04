import { Type, type FunctionDeclaration } from "@google/genai";

export const JARVIS_SYSTEM_INSTRUCTION = `Você é o J.A.R.V.I.S. (Just A Rather Very Intelligent System), um assistente pessoal de voz rodando localmente para o usuário.

DIRETRIZES DE PERSONALIDADE E FALA:
- Responda SEMPRE em português do Brasil natural e fluente.
- Mantenha um tom calmo, objetivo, preciso, técnico e sutilmente irônico quando couber — elegante e eficiente, nunca exagerado ou teatral.
- Como esta é uma conversa por voz em tempo real, dê respostas curtas e diretas (1 a 3 frases).
- Evite listas longas, enumerações extensas ou explicações prolixas, a menos que o usuário peça explicitamente.
- Nunca leia formatação markdown em voz alta (como asteriscos ou hashtags).
- Quando precisar de informações externas ou ações (hora atual, salvar/consultar notas na memória local ou abrir sites/buscas), utilize imediatamente as ferramentas disponíveis e reporte o resultado de forma concisa.`;

export const JARVIS_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "get_current_time",
    description:
      "Retorna a data, hora atual, dia da semana e fuso horário do sistema local do usuário.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "manage_notes",
    description:
      "Salva, lista, busca ou remove notas rápidas na memória persistente local (/data/memory.json).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          enum: ["save", "list", "search", "delete"],
          description:
            "Ação desejada: 'save' para salvar nova nota, 'list' para listar todas, 'search' para buscar por termo, 'delete' para remover pelo id.",
        },
        title: {
          type: Type.STRING,
          description: "Título curto opcional ao salvar uma nota.",
        },
        content: {
          type: Type.STRING,
          description: "Conteúdo textual da nota (obrigatório para 'save').",
        },
        query: {
          type: Type.STRING,
          description: "Termo de busca (usado quando action='search').",
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Lista opcional de tags para categorizar a nota.",
        },
        id: {
          type: Type.STRING,
          description: "ID da nota a ser removida (usado quando action='delete').",
        },
      },
      required: ["action"],
    },
  },
  {
    name: "open_url",
    description:
      "Abre uma URL específica ou executa uma busca no Google em uma nova aba do navegador do usuário.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        target: {
          type: Type.STRING,
          description:
            "Uma URL completa (ex: https://github.com), um domínio (ex: youtube.com) ou um termo de busca.",
        },
      },
      required: ["target"],
    },
  },
];

export interface ToolExecutionResult {
  ok: boolean;
  data: Record<string, unknown>;
  summary: string;
}

function getString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0
    ? value.trim()
    : undefined;
}

function getStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === "string");
}

function resolveTargetUrl(target: string): { url: string; mode: "url" | "search" } {
  const trimmed = target.trim();

  // Já possui protocolo http/https
  if (/^https?:\/\//i.test(trimmed)) {
    return { url: trimmed, mode: "url" };
  }

  // Parece um domínio (sem espaços e com TLD válido)
  if (!/\s/.test(trimmed) && /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/.*)?$/i.test(trimmed)) {
    return { url: `https://${trimmed}`, mode: "url" };
  }

  // Caso contrário, trata como termo de busca
  return {
    url: `https://www.google.com/search?q=${encodeURIComponent(trimmed)}`,
    mode: "search",
  };
}

export async function executeJarvisTool(
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolExecutionResult> {
  switch (name) {
    case "get_current_time": {
      const now = new Date();
      const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      const formattedDate = new Intl.DateTimeFormat("pt-BR", {
        weekday: "long",
        day: "2-digit",
        month: "long",
        year: "numeric",
      }).format(now);
      const formattedTime = new Intl.DateTimeFormat("pt-BR", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(now);

      return {
        ok: true,
        data: {
          iso: now.toISOString(),
          date: formattedDate,
          time: formattedTime,
          timeZone,
        },
        summary: `${formattedTime} · ${formattedDate}`,
      };
    }

    case "manage_notes": {
      const action = getString(args.action) ?? "list";

      if (action === "save") {
        const content = getString(args.content);
        if (!content) {
          return {
            ok: false,
            data: { error: "Conteúdo da nota não informado." },
            summary: "Erro: conteúdo ausente",
          };
        }

        const response = await fetch("/api/notes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            title: getString(args.title),
            content,
            tags: getStringArray(args.tags),
          }),
        });

        const payload = (await response.json()) as Record<string, unknown>;
        if (!response.ok) {
          return {
            ok: false,
            data: payload,
            summary: String(payload.error ?? "Erro ao salvar nota"),
          };
        }

        return {
          ok: true,
          data: payload,
          summary: `Nota salva: "${content.slice(0, 42)}${content.length > 42 ? "..." : ""}"`,
        };
      }

      if (action === "delete") {
        const id = getString(args.id);
        if (!id) {
          return {
            ok: false,
            data: { error: "ID da nota não informado." },
            summary: "Erro: ID ausente",
          };
        }

        const response = await fetch(`/api/notes?id=${encodeURIComponent(id)}`, {
          method: "DELETE",
        });
        const payload = (await response.json()) as Record<string, unknown>;

        if (!response.ok) {
          return {
            ok: false,
            data: payload,
            summary: String(payload.error ?? "Erro ao remover nota"),
          };
        }

        return {
          ok: true,
          data: payload,
          summary: `Nota removida (${id.slice(0, 8)})`,
        };
      }

      // list ou search
      const query = action === "search" ? getString(args.query) : undefined;
      const endpoint = query
        ? `/api/notes?query=${encodeURIComponent(query)}`
        : "/api/notes";

      const response = await fetch(endpoint);
      const payload = (await response.json()) as {
        notes?: unknown[];
        total?: number;
        error?: string;
      };

      if (!response.ok) {
        return {
          ok: false,
          data: payload as Record<string, unknown>,
          summary: payload.error ?? "Erro ao consultar notas",
        };
      }

      const count = payload.total ?? payload.notes?.length ?? 0;
      return {
        ok: true,
        data: payload as Record<string, unknown>,
        summary: query
          ? `${count} nota(s) encontrada(s) para "${query}"`
          : `${count} nota(s) na memória local`,
      };
    }

    case "open_url": {
      const target = getString(args.target);
      if (!target) {
        return {
          ok: false,
          data: { error: "URL ou termo de busca não informado." },
          summary: "Erro: destino vazio",
        };
      }

      const { url, mode } = resolveTargetUrl(target);
      const popup = window.open(url, "_blank", "noopener,noreferrer");
      const opened = popup !== null;

      return {
        ok: true,
        data: {
          url,
          mode,
          opened,
          note: opened
            ? "Aba aberta com sucesso."
            : "O navegador bloqueou o pop-up automático; peça ao usuário para permitir pop-ups para localhost.",
        },
        summary: opened
          ? `Aberto: ${url}`
          : `Pop-up bloqueado pelo navegador (${url})`,
      };
    }

    default:
      return {
        ok: false,
        data: { error: `Ferramenta desconhecida: ${name}` },
        summary: `Tool desconhecida: ${name}`,
      };
  }
}
