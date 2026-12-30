import React, { useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { Eye, EyeOff, Mail, Lock, User } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

const LOGO_SRC = '/assets/aistudio/05_-_Logo_Mis_habitos_367b12d1.png';

export const LoginView: React.FC = () => {
  const [mode, setMode] = useState<'login' | 'register' | 'reset'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [emailAlreadyRegistered, setEmailAlreadyRegistered] = useState(false);
  const [info, setInfo] = useState('');

  const handleGoogleSignIn = async () => {
    setError('');
    setInfo('');
    setEmailAlreadyRegistered(false);
    setLoading(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-closed-by-user') {
        setError('Cerraste la ventana de Google antes de terminar.');
      } else {
        setError('No se pudo iniciar sesión con Google. Intenta de nuevo.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setInfo('');
    setEmailAlreadyRegistered(false);

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError('Escribe tu correo electrónico.');
      return;
    }

    if (mode === 'reset') {
      setLoading(true);
      try {
        await sendPasswordResetEmail(auth, trimmedEmail);
        setInfo('Te enviamos un enlace a tu correo para recuperar tu contraseña.');
      } catch {
        setError('No pudimos enviar el correo de recuperación. Revisa la dirección.');
      } finally {
        setLoading(false);
      }
      return;
    }

    if (password.length < 8) {
      setError('La contraseña debe tener al menos 8 caracteres.');
      return;
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        if (name.trim()) {
          await updateProfile(cred.user, { displayName: name.trim().slice(0, 100) });
        }
      } else {
        await signInWithEmailAndPassword(auth, trimmedEmail, password);
      }
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/email-already-in-use') {
        setEmailAlreadyRegistered(true);
        setError('Este correo ya está registrado.');
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/wrong-password' ||
        code === 'auth/user-not-found'
      ) {
        setError('Correo o contraseña incorrectos.');
      } else if (code === 'auth/operation-not-allowed') {
        setError(
          'El inicio con correo y contraseña aún no está activado en Firebase Console. Usa Google o actívalo en Authentication.',
        );
      } else {
        setError('No se pudo completar el acceso. Intenta de nuevo.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#7B3FA0] flex items-center justify-center p-[20px]">
      <div className="card-featured w-full max-w-[460px] p-[30px] space-y-[25px]">
        <div className="flex flex-col items-center text-center space-y-[15px]">
          <img
            src={LOGO_SRC}
            alt="Logo de Mis hábitos"
            referrerPolicy="no-referrer"
            className="w-[84px] h-[84px] rounded-[20px]"
          />
          <h1 className="text-[40px] leading-tight font-bold text-[#3B2044]">
            Mis hábitos
          </h1>
          <p className="text-[16px] text-[#3B2044]">
            Toca un hábito, ve un ejemplo y cuenta lo que hiciste hoy.
          </p>
        </div>

        <button
          type="button"
          onClick={handleGoogleSignIn}
          disabled={loading}
          className="btn-gold w-full px-[20px] py-[12px] flex items-center justify-center gap-[12px] text-[16px]"
        >
          <span>Continuar con Google</span>
        </button>

        <div className="flex items-center gap-[15px]">
          <div className="h-[2px] flex-1 bg-[#B08D57]/40" />
          <span className="text-[14px] text-[#3B2044]">o con tu correo</span>
          <div className="h-[2px] flex-1 bg-[#B08D57]/40" />
        </div>

        <div className="grid grid-cols-2 gap-[10px]">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setError('');
              setEmailAlreadyRegistered(false);
            }}
            className={`min-h-[44px] rounded-[10px] border-2 font-bold text-[15px] transition-colors ${
              mode === 'login'
                ? 'bg-[#3B2044] text-[#FFFFFF] border-[#3B2044]'
                : 'bg-[#FFFFFF] text-[#3B2044] border-[#B08D57]'
            }`}
          >
            Iniciar sesión
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setError('');
              setEmailAlreadyRegistered(false);
            }}
            className={`min-h-[44px] rounded-[10px] border-2 font-bold text-[15px] transition-colors ${
              mode === 'register'
                ? 'bg-[#3B2044] text-[#FFFFFF] border-[#3B2044]'
                : 'bg-[#FFFFFF] text-[#3B2044] border-[#B08D57]'
            }`}
          >
            Crear cuenta
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-[15px]">
          {mode === 'register' && (
            <label className="block space-y-[6px]">
              <span className="text-[15px] font-bold text-[#3B2044]">Nombre</span>
              <div className="relative">
                <User className="w-5 h-5 text-[#3B2044] absolute left-[12px] top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Tu nombre"
                  maxLength={100}
                  className="w-full min-h-[46px] pl-[42px] pr-[14px] rounded-[10px] border-2 border-[#B08D57] text-[#3B2044] text-[16px] bg-[#FFFFFF]"
                />
              </div>
            </label>
          )}

          <label className="block space-y-[6px]">
            <span className="text-[15px] font-bold text-[#3B2044]">Correo</span>
            <div className="relative">
              <Mail className="w-5 h-5 text-[#3B2044] absolute left-[12px] top-1/2 -translate-y-1/2" />
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tucorreo@ejemplo.com"
                required
                className="w-full min-h-[46px] pl-[42px] pr-[14px] rounded-[10px] border-2 border-[#B08D57] text-[#3B2044] text-[16px] bg-[#FFFFFF]"
              />
            </div>
          </label>

          {mode !== 'reset' && (
            <label className="block space-y-[6px]">
              <span className="text-[15px] font-bold text-[#3B2044]">
                Contraseña (mínimo 8 caracteres)
              </span>
              <div className="relative">
                <Lock className="w-5 h-5 text-[#3B2044] absolute left-[12px] top-1/2 -translate-y-1/2" />
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  minLength={8}
                  required
                  className="w-full min-h-[46px] pl-[42px] pr-[50px] rounded-[10px] border-2 border-[#B08D57] text-[#3B2044] text-[16px] bg-[#FFFFFF]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                  className="absolute right-[4px] top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center text-[#3B2044]"
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </label>
          )}

          {error && (
            <div
              role="alert"
              className="p-[15px] rounded-[10px] border-2 border-[#3B2044] bg-[#FAF0F5] text-[#3B2044] space-y-[10px]"
            >
              <p className="text-[15px] font-bold">{error}</p>
              {emailAlreadyRegistered && (
                <button
                  type="button"
                  onClick={() => {
                    setMode('login');
                    setError('');
                    setEmailAlreadyRegistered(false);
                  }}
                  className="btn-gold px-[15px] py-[8px] text-[14px]"
                >
                  Ir a iniciar sesión
                </button>
              )}
            </div>
          )}

          {info && (
            <div className="p-[15px] rounded-[10px] border-2 border-[#D4AF37] bg-[#FFFDF5] text-[#3B2044] text-[15px]">
              {info}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="btn-purple-deep w-full px-[20px] py-[12px] text-[16px]"
          >
            {loading
              ? 'Un momento...'
              : mode === 'register'
                ? 'Crear cuenta'
                : mode === 'reset'
                  ? 'Enviar enlace de recuperación'
                  : 'Entrar'}
          </button>

          {mode === 'login' && (
            <button
              type="button"
              onClick={() => {
                setMode('reset');
                setError('');
                setInfo('');
              }}
              className="w-full min-h-[44px] text-[15px] text-[#3B2044] underline"
            >
              ¿Olvidaste tu contraseña?
            </button>
          )}

          {mode === 'reset' && (
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
                setInfo('');
              }}
              className="w-full min-h-[44px] text-[15px] text-[#3B2044] underline"
            >
              Volver a iniciar sesión
            </button>
          )}
        </form>
      </div>
    </div>
  );
};
