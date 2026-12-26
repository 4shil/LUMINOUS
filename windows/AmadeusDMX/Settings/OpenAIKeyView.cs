// OpenAI-compatible provider endpoint, optional API key (supports keyless local servers like Ollama / LM Studio / vLLM),
// model selector (auto-loaded from GET <endpoint>/models), and live connection test.
// Shared by Settings › Director and the setup wizard.
using System.Diagnostics;
using System.Net.Http.Headers;
using System.Text.Json;

namespace AmadeusDMX;

public sealed class OpenAIKeyView(AppModel model)
{
    public const string BaseUrlKey = "openai.baseUrl";
    public const string ModelKey = "openai.model";
    public const string DefaultBaseUrl = "https://api.openai.com/v1";

    static readonly HttpClient Http = new() { Timeout = TimeSpan.FromSeconds(10) };

    readonly TextBox _endpoint = new()
    {
        Header = L("Provider endpoint (works with or without API key)"),
        PlaceholderText = DefaultBaseUrl,
        Text = Defaults.Standard.String(BaseUrlKey) ?? DefaultBaseUrl,
    };
    readonly PasswordBox _entry = new() { PlaceholderText = L("API key (optional for keyless / local endpoints)") };
    readonly ComboBox _modelBox = new()
    {
        Header = L("Model"),
        IsEditable = true,
        PlaceholderText = L("Type a model ID or click Test & Load Models"),
        HorizontalAlignment = HorizontalAlignment.Stretch,
    };
    readonly List<string> _loadedModels = [];
    KeySource _source = KeySource.Current(Keychain.OpenAIKey, model.Workspace);
    (bool Ok, string Text)? _check;
    bool _checking;
    string? _note;
    readonly ContentControl _inUse = Host(), _warning = Host(), _buttons = Host(), _result = Host();

    static ContentControl Host() => new() { HorizontalContentAlignment = HorizontalAlignment.Stretch, IsTabStop = false };

    string TrimmedKey => _entry.Password.Trim();

    string ActiveEndpoint
    {
        get
        {
            var raw = _endpoint.Text.Trim().TrimEnd('/');
            return raw.Length > 0 ? raw : DefaultBaseUrl;
        }
    }

    string ActiveModel => (_modelBox.Text ?? "").Trim();

    bool ValidEndpoint =>
        ActiveEndpoint.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
        ActiveEndpoint.StartsWith("https://", StringComparison.OrdinalIgnoreCase);

    public FrameworkElement Build()
    {
        var savedModel = Defaults.Standard.String(ModelKey);
        if (!string.IsNullOrWhiteSpace(savedModel)) _modelBox.Text = savedModel;

        _endpoint.TextChanged += (_, _) => { _check = null; _note = null; Refresh(); };
        _entry.PasswordChanged += (_, _) => { _check = null; _note = null; Refresh(); };
        _modelBox.TextSubmitted += (_, _) => { _note = null; Refresh(); };
        _entry.KeyDown += (_, e) => { if (e.Key == Windows.System.VirtualKey.Enter) { Save(); e.Handled = true; } };

        var root = UI.VStack(10, _inUse, _endpoint, _entry, _modelBox, _warning, _buttons, _result);
        root.Loaded += (_, _) =>
        {
            _source = KeySource.Current(Keychain.OpenAIKey, model.Workspace);
            var saved = Defaults.Standard.String(BaseUrlKey);
            if (!string.IsNullOrWhiteSpace(saved)) _endpoint.Text = saved;
            var sm = Defaults.Standard.String(ModelKey);
            if (!string.IsNullOrWhiteSpace(sm) && string.IsNullOrWhiteSpace(_modelBox.Text)) _modelBox.Text = sm;
            Refresh();
        };
        Refresh();
        return root;
    }

    void Refresh()
    {
        var save = UI.Button(L("Save"), Save).Disabled(!ValidEndpoint);
        if (ValidEndpoint) save.Prominent();

        var check = UI.Button(_checking ? L("Testing…") : L("Test & Load Models"), () => _ = Verify())
            .Disabled(_checking || !ValidEndpoint);

        _inUse.Content = UI.VStack(10, InUse(), model.AiKeyWarning is { } refused ? Form.Note("key", refused, Tint.Orange) : null);
        _warning.Content = !ValidEndpoint
            ? Form.Note("exclamationmark.triangle", L("Endpoint URL must start with https:// or http://"), Tint.Orange)
            : null;
        _buttons.Content = UI.HStack(8,
            save,
            check,
            _source.Where == KeySource.Kind.Stored ? UI.Button(L("Remove Key"), Remove).Foreground(Tint.Red) : null,
            UI.Spacer(),
            UI.Link(L("Get a key"), () => Dialogs.OpenURL("https://platform.openai.com/api-keys")).Font(Font.Callout));
        _result.Content = UI.VStack(6,
            _check is { } c ? Form.Note(c.Ok ? "checkmark.circle.fill" : "xmark.octagon.fill", c.Text, c.Ok ? Tint.Green : Tint.Red) : null,
            _note is { } n ? UI.Text(n, Font.Callout).Secondary().Wrap() : null);
    }

    UIElement InUse()
    {
        var ep = ActiveEndpoint;
        var modelInfo = ActiveModel.Length > 0 ? $" · {ActiveModel}" : "";
        if (_source.Where == KeySource.Kind.Stored)
            return Form.Note("key.fill", L("In use: {0} via {1}{2}", KeySource.Masked(_source.Key), ep, modelInfo), null, Font.Body);
        if (_source.Where == KeySource.Kind.EnvFile)
            return Form.Note("doc.text", L("In use: key in engine folder's .env via {0}{1}", ep, modelInfo), null, Font.Body);
        if (!string.Equals(ep, DefaultBaseUrl, StringComparison.OrdinalIgnoreCase))
            return Form.Note("globe", L("In use: keyless endpoint {0}{1}", ep, modelInfo), null, Font.Body);
        return Form.Note("key", L("No key yet: enter an API key, or set a keyless provider base URL (e.g. Ollama / LM Studio)."), null, Font.Body);
    }

    void Save()
    {
        if (!ValidEndpoint) return;
        var ep = ActiveEndpoint;
        Defaults.Standard.Set(BaseUrlKey, ep);

        if (ActiveModel.Length > 0) Defaults.Standard.Set(ModelKey, ActiveModel);
        else Defaults.Standard.Remove(ModelKey);

        if (TrimmedKey.Length > 0)
        {
            Keychain.OpenAIKey = TrimmedKey;
            _entry.Password = "";
        }
        Changed(L("Saved."));
        _ = Verify(Keychain.OpenAIKey, ep);
    }

    void Remove()
    {
        Keychain.OpenAIKey = null;
        Changed(model.Workspace?.HasEnvKey == true ? L("Key removed. The engine folder's .env key is used again.") : L("Key removed (endpoint stays saved for keyless use)."));
    }

    void Changed(string text)
    {
        _source = KeySource.Current(Keychain.OpenAIKey, model.Workspace);
        _check = null;
        _ = model.RestartSetupService();
        _note = model.EngineRunning ? text + " " + L("The running show keeps the old settings until it is started again.") : text;
        Refresh();
    }

    /// Calls GET <endpoint>/models (with Bearer key if provided, or keyless) and populates the Model dropdown.
    async Task Verify(string? given = null, string? endpoint = null)
    {
        var ep = (endpoint ?? ActiveEndpoint).Trim().TrimEnd('/');
        var key = given ?? (TrimmedKey.Length > 0 ? TrimmedKey : (_source.Where == KeySource.Kind.Stored ? _source.Key : null));
        _checking = true;
        Refresh();
        var sw = Stopwatch.StartNew();
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Get, $"{ep}/models");
            if (!string.IsNullOrEmpty(key))
                req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", key);
            using var resp = await Http.SendAsync(req);
            sw.Stop();
            var ms = sw.ElapsedMilliseconds;
            var code = (int)resp.StatusCode;
            if (code == 200)
            {
                var body = await resp.Content.ReadAsStringAsync();
                PopulateModels(body);
                _check = (true, _loadedModels.Count > 0
                    ? L("Connected to {0} ({1} ms) · {2} model(s) loaded.", ep, ms, _loadedModels.Count)
                    : L("Connected to {0} ({1} ms).", ep, ms));
            }
            else if (code == 401)
            {
                _check = (false, L("Provider rejected auth (401 Unauthorized) at {0}. Add a valid API key.", ep));
            }
            else if (code == 429)
            {
                _check = (true, L("Endpoint reached, quota or rate limit hit (429) at {0}.", ep));
            }
            else
            {
                _check = (false, L("Provider answered HTTP {0} at {1}.", code, ep));
            }
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException or UriFormatException)
        {
            sw.Stop();
            _check = (false, L("Couldn't reach {0}: {1}", ep, e.Message));
        }
        _checking = false;
        Refresh();
    }

    void PopulateModels(string json)
    {
        try
        {
            using var doc = JsonDocument.Parse(json);
            if (!doc.RootElement.TryGetProperty("data", out var data) || data.ValueKind != JsonValueKind.Array) return;
            _loadedModels.Clear();
            foreach (var item in data.EnumerateArray())
            {
                if (item.TryGetProperty("id", out var idProp) && idProp.ValueKind == JsonValueKind.String)
                {
                    var id = idProp.GetString();
                    if (!string.IsNullOrWhiteSpace(id)) _loadedModels.Add(id);
                }
                if (_loadedModels.Count >= 200) break;
            }
            var prev = ActiveModel;
            _modelBox.Items.Clear();
            foreach (var m in _loadedModels) _modelBox.Items.Add(m);
            if (prev.Length > 0) _modelBox.Text = prev;
            else if (_loadedModels.Count > 0) _modelBox.Text = _loadedModels[0];
        }
        catch (JsonException) { }
    }
}
