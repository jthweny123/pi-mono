import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// Mocks must be defined before imports that use them
vi.mock('../src/components/AgentInterface.js', async () => {
    const { LitElement } = await import('lit');
    class MockAgentInterface extends LitElement {
        session: any;
        enableAttachments = false;
        enableModelSelector = false;
        enableThinkingSelector = false;
        showThemeToggle = false;
        onApiKeyRequired: any;
        onBeforeSend: any;
        onCostClick: any;
    }
    // Register the element to allow creation via document.createElement or new
    if (!customElements.get('agent-interface')) {
        customElements.define('agent-interface', MockAgentInterface);
    }
    return {
        AgentInterface: MockAgentInterface
    };
});

vi.mock('../src/tools/artifacts/index.js', async () => {
    const { LitElement } = await import('lit');
    class MockArtifactsPanel extends LitElement {
        agent: any;
        sandboxUrlProvider: any;
        tool = { name: 'artifacts' };
        artifacts = new Map();
        collapsed = false;
        overlay = false;
        onArtifactsChange: any;
        onClose: any;
        onOpen: any;
        reconstructFromMessages = vi.fn().mockResolvedValue(undefined);
    }
    if (!customElements.get('artifacts-panel')) {
        customElements.define('artifacts-panel', MockArtifactsPanel);
    }
    return {
        ArtifactsPanel: MockArtifactsPanel,
        ArtifactsToolRenderer: class {}
    };
});

vi.mock('../src/tools/renderer-registry.js', () => ({
    registerToolRenderer: vi.fn()
}));

vi.mock('../src/utils/i18n.js', () => ({
    i18n: (key: string) => key
}));

import { ChatPanel } from '../src/ChatPanel';

describe('ChatPanel', () => {
    let element: ChatPanel;

    beforeEach(() => {
        Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1024 });
        element = new ChatPanel();
        document.body.appendChild(element);
    });

    afterEach(() => {
        document.body.removeChild(element);
    });

    it('should be defined', () => {
        expect(customElements.get('pi-chat-panel')).toBeDefined();
        expect(element).toBeInstanceOf(ChatPanel);
    });

    it('should render "No agent set" initially', async () => {
        await element.updateComplete;
        const text = element.textContent?.trim();
        expect(text).toContain('No agent set');
    });

    it('should set agent and render interface', async () => {
        const mockAgent = {
            state: {
                messages: [],
                tools: []
            },
            setTools: vi.fn()
        };

        await element.setAgent(mockAgent as any);
        await element.updateComplete;

        const interfaceEl = element.querySelector('agent-interface');
        expect(interfaceEl).not.toBeNull();
        expect(element.agent).toBe(mockAgent);
    });

    it('should show artifacts panel when artifacts exist', async () => {
        const mockAgent = {
            state: {
                messages: [],
                tools: []
            },
            setTools: vi.fn()
        };

        await element.setAgent(mockAgent as any);
        await element.updateComplete;

        const artifactsPanel = element.artifactsPanel as any;
        expect(artifactsPanel).toBeDefined();

        // Simulate artifacts added
        artifactsPanel.artifacts.set('file1', {});
        // Trigger change callback manually since mock doesn't call it automatically
        if (artifactsPanel.onArtifactsChange) {
            artifactsPanel.onArtifactsChange();
        }

        await element.updateComplete;

        const artifactsContainer = element.querySelector('.relative > div:last-child') as HTMLElement;
        expect(artifactsContainer.style.display).not.toBe('none');
        expect(artifactsContainer.style.width).toBe('50%');
    });
});
