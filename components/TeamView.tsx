'use client'

import React, { useMemo, useState } from 'react'
import { useStore } from '@/lib/store'
import { cx, initials, rpcErrorMessage } from '@/lib/utils'
import type { Profile, Role } from '@/lib/types'

/** Department label derived from role — the schema has no department column. */
function departmentOf(role: Role): string {
  return role === 'admin' ? 'Management' : 'Counseling'
}

const ROLE_LABEL: Record<Role, string> = {
  admin: 'Super Admin',
  counselor: 'Career Counselor',
}

export default function TeamView() {
  const { profiles, me, setRole, adminCreateUser, refreshProfiles } = useStore()
  const [showCreate, setShowCreate] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [newRole, setNewRole] = useState<Role>('counselor')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [okMsg, setOkMsg] = useState<string | null>(null)

  /** Employee IDs: stable, ordered by account creation. */
  const withEmployeeId = useMemo(() => {
    return [...profiles]
      .sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : 0))
      .map((p, i) => ({ profile: p, employeeId: `EMP-${String(i + 1).padStart(3, '0')}` }))
  }, [profiles])

  async function handleCreate() {
    setBusy(true)
    setError(null)
    try {
      await adminCreateUser(email.trim(), password, name.trim(), newRole)
      setOkMsg(`Account created for ${email.trim()} (${ROLE_LABEL[newRole]})`)
      setEmail('')
      setPassword('')
      setName('')
      setShowCreate(false)
      setTimeout(() => setOkMsg(null), 4000)
    } catch (err) {
      setError(rpcErrorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  async function handleRole(userId: string, role: Role) {
    try {
      await setRole(userId, role)
    } catch (err) {
      setError(rpcErrorMessage(err))
    }
  }

  async function handleToggleActive(p: Profile) {
    try {
      await setRole(p.id, p.role, !p.is_active)
      await refreshProfiles()
    } catch (err) {
      setError(rpcErrorMessage(err))
    }
  }

  const formOk = email.includes('@') && password.length >= 8 && name.trim().length >= 2

  return (
    <div className="space-y-5 p-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-[16px] font-semibold tracking-tight text-ink">Team Settings</h2>
          <p className="mt-0.5 text-[12px] text-ink-faint">
            {profiles.length} account{profiles.length === 1 ? '' : 's'} · {profiles.filter((p) => p.is_active).length} active
          </p>
        </div>
        <button onClick={() => setShowCreate((s) => !s)} className="btn-primary">
          {showCreate ? 'Cancel' : 'New account'}
        </button>
      </div>

      {okMsg && (
        <p className="rounded-md bg-successBg px-3 py-2 text-[12px] font-medium text-success">{okMsg}</p>
      )}
      {error && (
        <p className="rounded-md bg-errorBg px-3 py-2 text-[12px] font-medium text-error">{error}</p>
      )}

      {showCreate && (
        <div className="grid grid-cols-2 gap-3 rounded-lg border border-hairline bg-surface p-4 animate-fade-up">
          <label className="block">
            <span className="label">Full name *</span>
            <input value={name} onChange={(e) => setName(e.target.value)} className="input" autoFocus />
          </label>
          <label className="block">
            <span className="label">Email *</span>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="input" />
          </label>
          <label className="block">
            <span className="label">
              Password * <span className="text-ink-faint">(min 8 chars)</span>
            </span>
            <input type="text" value={password} onChange={(e) => setPassword(e.target.value)} className="input num" />
          </label>
          <label className="block">
            <span className="label">Role *</span>
            <select value={newRole} onChange={(e) => setNewRole(e.target.value as Role)} className="input">
              <option value="counselor">Career Counselor</option>
              <option value="admin">Super Admin</option>
            </select>
          </label>
          <div className="col-span-2 flex items-center justify-end gap-2">
            <span className="mr-auto text-[11px] text-ink-faint">
              Department is derived from the role — Management for admins, Counseling for counselors.
            </span>
            <button onClick={() => setShowCreate(false)} className="btn-secondary">
              Cancel
            </button>
            <button onClick={() => void handleCreate()} disabled={!formOk || busy} className="btn-primary">
              {busy ? 'Creating…' : 'Create account'}
            </button>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-hairline bg-surface">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-hairline bg-gray-100 text-left text-[11px] font-medium text-ink-soft">
              <th className="px-4 py-2 font-semibold">User</th>
              <th className="px-4 py-2 font-semibold">Employee ID</th>
              <th className="px-4 py-2 font-semibold">Email</th>
              <th className="px-4 py-2 font-semibold">Department</th>
              <th className="px-4 py-2 font-semibold">Role</th>
              <th className="px-4 py-2 font-semibold">Status</th>
              <th className="px-4 py-2 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody>
            {withEmployeeId.map(({ profile: p, employeeId }) => {
              const isSelf = p.id === me?.userId
              return (
                <tr key={p.id} className="border-b border-hairline transition-colors last:border-b-0 hover:bg-gray-100/60">
                  {/* User */}
                  <td className="px-4 py-2">
                    <span className="flex items-center gap-2.5">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary-soft text-[10px] font-semibold text-primary">
                        {initials(p.full_name || p.email)}
                      </span>
                      <span className="font-medium text-ink">
                        {p.full_name || '—'}
                        {isSelf && <span className="ml-1.5 text-[10px] font-semibold text-ink-faint">(you)</span>}
                      </span>
                    </span>
                  </td>
                  {/* Employee ID */}
                  <td className="num px-4 py-2 text-ink-soft">{employeeId}</td>
                  {/* Email */}
                  <td className="px-4 py-2 text-ink-soft">{p.email}</td>
                  {/* Department */}
                  <td className="px-4 py-2 text-ink-soft">{departmentOf(p.role)}</td>
                  {/* Role */}
                  <td className="px-4 py-2">
                    {isSelf || !p.is_active ? (
                      <span className={cx('font-medium', p.role === 'admin' ? 'text-primary' : 'text-ink')}>{ROLE_LABEL[p.role]}</span>
                    ) : (
                      <select
                        value={p.role}
                        aria-label={`Role for ${p.full_name || p.email}`}
                        onChange={(e) => void handleRole(p.id, e.target.value as Role)}
                        className="h-7 rounded-md border border-lineStrong bg-surface px-1.5 text-[12px] text-ink outline-none transition-colors focus:border-primary"
                      >
                        <option value="counselor">Career Counselor</option>
                        <option value="admin">Super Admin</option>
                      </select>
                    )}
                  </td>
                  {/* Status */}
                  <td className="px-4 py-2">
                    <span
                      className={cx(
                        'badge',
                        p.is_active
                          ? 'bg-successBg text-success ring-1 ring-inset ring-success/15'
                          : 'bg-gray-100 text-ink-soft ring-1 ring-inset ring-gray-300/60'
                      )}
                    >
                      {p.is_active ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  {/* Actions */}
                  <td className="px-4 py-2 text-right">
                    {isSelf ? (
                      <span className="text-[11px] text-ink-faint">—</span>
                    ) : p.is_active ? (
                      <button
                        onClick={() => void handleToggleActive(p)}
                        className="text-[12px] font-medium text-error transition-colors hover:underline"
                      >
                        Disable
                      </button>
                    ) : (
                      <button
                        onClick={() => void handleToggleActive(p)}
                        className="text-[12px] font-medium text-success transition-colors hover:underline"
                      >
                        Enable
                      </button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}
