import { useEffect, useState } from "react";

async function fetchUsers(): Promise<string[]> {
  return ["ada"];
}

export function useUsers(): string[] {
  const [users, setUsers] = useState<string[]>([]);
  useEffect(() => {
    fetchUsers();
  }, []);
  return users;
}

export async function loadAll(): Promise<void> {
  fetchUsers();
}
