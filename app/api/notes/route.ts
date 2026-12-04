import { NextRequest, NextResponse } from "next/server";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

export interface JarvisNote {
  id: string;
  title: string;
  content: string;
  tags: string[];
  createdAt: string;
}

interface MemoryStore {
  notes: JarvisNote[];
}

const DATA_DIR = path.join(process.cwd(), "data");
const MEMORY_FILE = path.join(DATA_DIR, "memory.json");

async function readMemory(): Promise<MemoryStore> {
  try {
    const raw = await readFile(MEMORY_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<MemoryStore>;
    return {
      notes: Array.isArray(parsed.notes) ? parsed.notes : [],
    };
  } catch (error: unknown) {
    const isNotFound =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: string }).code === "ENOENT";

    if (isNotFound) {
      const initial: MemoryStore = { notes: [] };
      await writeMemory(initial);
      return initial;
    }
    throw error;
  }
}

async function writeMemory(store: MemoryStore): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true });
  await writeFile(MEMORY_FILE, JSON.stringify(store, null, 2), "utf-8");
}

export async function GET(request: NextRequest) {
  try {
    const store = await readMemory();
    const query = request.nextUrl.searchParams.get("query")?.trim().toLowerCase();

    const notes = query
      ? store.notes.filter(
          (note) =>
            note.title.toLowerCase().includes(query) ||
            note.content.toLowerCase().includes(query) ||
            note.tags.some((tag) => tag.toLowerCase().includes(query)),
        )
      : store.notes;

    return NextResponse.json({ notes, total: notes.length });
  } catch (error) {
    console.error("[api/notes] GET error:", error);
    return NextResponse.json(
      { error: "Falha ao ler a memória local." },
      { status: 500 },
    );
  }
}

interface CreateNoteBody {
  title?: unknown;
  content?: unknown;
  tags?: unknown;
}

export async function POST(request: NextRequest) {
  try {
    const body = (await request.json()) as CreateNoteBody;
    const content =
      typeof body.content === "string" ? body.content.trim() : "";

    if (!content) {
      return NextResponse.json(
        { error: "O campo 'content' é obrigatório para salvar uma nota." },
        { status: 400 },
      );
    }

    const title =
      typeof body.title === "string" && body.title.trim().length > 0
        ? body.title.trim()
        : content.slice(0, 48);

    const tags = Array.isArray(body.tags)
      ? body.tags
          .filter((tag): tag is string => typeof tag === "string")
          .map((tag) => tag.trim())
          .filter(Boolean)
      : [];

    const store = await readMemory();
    const note: JarvisNote = {
      id: crypto.randomUUID(),
      title,
      content,
      tags,
      createdAt: new Date().toISOString(),
    };

    store.notes.unshift(note);
    await writeMemory(store);

    return NextResponse.json({ note, total: store.notes.length }, { status: 201 });
  } catch (error) {
    console.error("[api/notes] POST error:", error);
    return NextResponse.json(
      { error: "Falha ao gravar nota na memória local." },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const id = request.nextUrl.searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json(
        { error: "Informe o parâmetro 'id' da nota a remover." },
        { status: 400 },
      );
    }

    const store = await readMemory();
    const before = store.notes.length;
    store.notes = store.notes.filter((note) => note.id !== id);

    if (store.notes.length === before) {
      return NextResponse.json(
        { error: "Nota não encontrada." },
        { status: 404 },
      );
    }

    await writeMemory(store);
    return NextResponse.json({ deletedId: id, total: store.notes.length });
  } catch (error) {
    console.error("[api/notes] DELETE error:", error);
    return NextResponse.json(
      { error: "Falha ao remover nota da memória local." },
      { status: 500 },
    );
  }
}
