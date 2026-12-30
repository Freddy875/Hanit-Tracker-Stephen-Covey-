import React from 'react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Ocurrió un problema inesperado.',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#7B3FA0] flex items-center justify-center p-[20px]">
          <div className="card-featured max-w-md w-full p-[30px] text-center space-y-[20px]">
            <h1 className="text-[28px] font-bold text-[#3B2044]">
              Algo salió mal
            </h1>
            <p className="text-[16px] text-[#3B2044]">
              Recarga la página para continuar con Mis hábitos.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-gold px-[25px] py-[12px] w-full"
            >
              Recargar
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
