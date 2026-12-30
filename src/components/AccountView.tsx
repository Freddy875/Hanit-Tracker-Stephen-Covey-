import React, { useState } from 'react';
import { signOut, updateProfile } from 'firebase/auth';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Download, LogOut } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { AppConfigResponse, TokenStateClient, UserProfile } from '../types';

interface AccountViewProps {
  profile: UserProfile | null;
  config: AppConfigResponse | null;
  tokenState: TokenStateClient | null;
}

export const AccountView: React.FC<AccountViewProps> = ({
  profile,
  config,
  tokenState,
}) => {
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState('');
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();

  const plan = tokenState?.plan || (config?.isAdmin ? 'premium' : profile?.plan || 'free');

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || !displayName.trim()) return;
    setSaving(true);
    setSavedMsg('');
    try {
      const clean = displayName.trim().slice(0, 100);
      await updateDoc(doc(db, 'users', profile.uid), {
        displayName: clean,
        updatedAt: serverTimestamp(),
      });
      if (auth.currentUser) {
        await updateProfile(auth.currentUser, { displayName: clean });
      }
      setSavedMsg('Nombre actualizado.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${profile.uid}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-[25px] max-w-[780px]">
      <header className="space-y-[6px]">
        <h1 className="text-[40px] leading-tight font-bold text-[#FFFFFF]">
          Mi cuenta
        </h1>
        <p className="text-[16px] text-[#FFFFFF]">
          Administra tu nombre, tu instalación en celular y tu sesión.
        </p>
      </header>

      <section className="card-featured p-[25px] space-y-[20px]">
        <div className="flex items-center gap-[15px]">
          {profile?.photoURL ? (
            <img
              src={profile.photoURL}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-[56px] h-[56px] rounded-full border-2 border-[#D4AF37] object-cover"
            />
          ) : (
            <div className="w-[56px] h-[56px] rounded-full bg-[#5F2D79] text-[#D4AF37] border-2 border-[#D4AF37] flex items-center justify-center text-[22px] font-bold">
              {(profile?.displayName || 'U').charAt(0).toUpperCase()}
            </div>
          )}
          <div>
            <p className="text-[20px] font-bold text-[#3B2044]">
              {profile?.displayName || 'Usuario'}
            </p>
            <p className="text-[15px] text-[#3B2044]/80">{profile?.email}</p>
            <p className="text-[14px] font-bold text-[#3B2044]">
              Plan: {plan === 'premium' ? 'Premium' : 'Gratis'}
              {config?.isAdmin ? ' (Administrador)' : ''}
            </p>
          </div>
        </div>

        <form onSubmit={handleSaveName} className="space-y-[12px]">
          <label className="block space-y-[6px]">
            <span className="text-[15px] font-bold text-[#3B2044]">
              Nombre para mostrar
            </span>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={100}
              className="w-full min-h-[46px] px-[14px] rounded-[10px] border-2 border-[#B08D57] text-[16px]"
            />
          </label>
          <button
            type="submit"
            disabled={saving || !displayName.trim()}
            className="btn-gold px-[20px] py-[10px]"
          >
            {saving ? 'Guardando...' : 'Guardar nombre'}
          </button>
          {savedMsg && <p className="text-[15px] text-[#3B2044]">{savedMsg}</p>}
        </form>
      </section>

      {!isInstalled && (isInstallable || isIOS) && (
        <section className="card-surface p-[25px] space-y-[12px]">
          <h2 className="text-[22px] font-bold text-[#3B2044]">
            Instalar Mis hábitos en tu celular
          </h2>
          <p className="text-[16px] text-[#3B2044]">
            Agrégala a tu pantalla de inicio para entrar en un toque.
          </p>
          {isInstallable ? (
            <button
              type="button"
              onClick={() => void install()}
              className="btn-gold px-[20px] py-[10px] inline-flex items-center gap-[8px]"
            >
              <Download className="w-5 h-5" />
              <span>Instalar app</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowIOSGuide((v) => !v)}
              className="btn-gold px-[20px] py-[10px] inline-flex items-center gap-[8px]"
            >
              <Download className="w-5 h-5" />
              <span>Cómo instalar en iPhone / iPad</span>
            </button>
          )}
          {showIOSGuide && (
            <p className="p-[14px] rounded-[10px] bg-[#FAF6F0] border-2 border-[#B08D57] text-[15px] text-[#3B2044]">
              1. Toca el botón <strong>Compartir</strong> en Safari.
              <br />
              2. Desliza y elige <strong>Agregar a inicio</strong>.
            </p>
          )}
        </section>
      )}

      <section className="card-surface p-[25px]">
        <button
          type="button"
          onClick={() => void signOut(auth)}
          className="btn-purple-deep px-[22px] py-[12px] inline-flex items-center gap-[10px]"
        >
          <LogOut className="w-5 h-5" />
          <span>Cerrar sesión</span>
        </button>
      </section>
    </div>
  );
};
