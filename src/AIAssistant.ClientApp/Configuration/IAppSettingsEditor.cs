namespace AIAssistant.ClientApp.Configuration;

public interface IAppSettingsEditor
{
    string SettingsFilePath { get; }

    AppSettingsSnapshot Load();

    void Save(AppSettingsSnapshot snapshot);
}
