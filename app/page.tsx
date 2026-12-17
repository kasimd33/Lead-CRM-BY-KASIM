'use client'

import dynamic from 'next/dynamic'
import { StoreProvider, useStore } from '@/lib/store'
import LoginScreen from '@/components/LoginScreen'

const Workspace = dynamic(() => import('@/components/Workspace'), { ssr: false })
const Login = dynamic(() => import('@/components/LoginScreen'), { ssr: false })

function Gate() {
  const { me, loading } = useStore()

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-canvas">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm font-medium text-ink-soft">Loading Leads CRM…</p>
        </div>
      </div>
    )
  }
  return me ? <Workspace /> : <Login />
}

export default function Page() {
  return (
    <StoreProvider>
      <Gate />
    </StoreProvider>
  )
}
