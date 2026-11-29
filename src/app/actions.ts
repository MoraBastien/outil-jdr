"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { getGroups, getUserByCode } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { createSession, destroySession, setFocusGroupId } from "@/lib/session";

export type LoginState = { error?: string } | undefined;

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const code = String(formData.get("code") ?? "");
  const user = await getUserByCode(code);
  if (!user) return { error: "Code inconnu." };

  await createSession(user.id);
  redirect(user.role === "admin" ? "/admin" : "/accueil");
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect("/");
}

/** MJ : choisit le groupe affiché par tous les outils (null : tous les groupes). */
export async function setFocusGroupAction(groupId: string | null): Promise<void> {
  await requireAdmin();
  const valid = groupId && (await getGroups()).some((g) => g.id === groupId) ? groupId : null;
  await setFocusGroupId(valid);
  revalidatePath("/", "layout");
}
